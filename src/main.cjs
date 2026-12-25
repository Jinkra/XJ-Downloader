const { app, BrowserWindow, Menu, Tray, Notification, dialog, ipcMain, shell, clipboard } = require('electron');
const { mkdir, mkdtemp, readFile, rename, rm, writeFile } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const { activate, activationState, loadActivation } = require('./activation.cjs');
const { loadSettings, getSettings, saveSettings } = require('./settings.cjs');
const { PLATFORMS, MUSIC_PLATFORMS, extractUrl, platformOf, loginStatus, clearLogin, replaceLogin, SITE_PARTITION } = require('./platforms.cjs');
const ytdlp = require('./ytdlp.cjs');
const native = require('./downloader.cjs');
const tools = require('./tools.cjs');
const media = require('./media.cjs');
const engineUpdate = require('./engine-update.cjs');
const musicEngineUpdate = require('./music-engine-update.cjs');
const musicdl = require('./musicdl.cjs');
const appUpdate = require('./app-update.cjs');
const author = require('./sites/author.cjs');
const music = require('./music.cjs');
const musicEngine = require('./music-engine.cjs');
const { searchVideos } = require('./video-search.cjs');
const clip = require('./clip.cjs');
const cookieImport = require('./cookie-import.cjs');
const browserLogin = require('./browser-login.cjs');

clip.registerScheme(); // 自定义协议必须在 app ready 之前登记
const sites = { douyin: require('./sites/douyin.cjs'), kuaishou: require('./sites/kuaishou.cjs'), xiaohongshu: require('./sites/xiaohongshu.cjs') };

const { version } = require('../package.json');
// Windows reads .ico files through system APIs that cannot look inside app.asar, so the installed
// build ships the icon next to the app (resources/icon.ico); otherwise windows and the tray fall
// back to Electron's default icon.
const ICON = app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(__dirname, 'ui', 'brand', 'icon.ico');
// Test hooks only work from source; a packaged build always requires activation.
const TEST = process.env.XJ_TEST === '1' && !app.isPackaged;

if (TEST && process.env.XJ_USERDATA) app.setPath('userData', process.env.XJ_USERDATA);
if (!app.requestSingleInstanceLock()) app.quit();
// Dev/test runs use their own ID so they never pollute the installed app's taskbar icon cache.
app.setAppUserModelId(app.isPackaged ? 'com.jinkra.downloader' : 'com.jinkra.downloader.dev');
Menu.setApplicationMenu(null);

let main = null;
let quitting = false;

function secureWindow(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) { event.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); }
  });
}

// ---------- activation (same flow as 小金同学) ----------
function requireActivation() {
  return new Promise((resolve) => {
    const win = new BrowserWindow({ width: 1000, height: 700, minWidth: 560, minHeight: 560, title: '小金下载器', icon: ICON,
      backgroundColor: '#f0f5fc', autoHideMenuBar: true, show: false,
      webPreferences: { preload: path.join(__dirname, 'activation-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged } });
    win.removeMenu();
    secureWindow(win);
    const owns = (event) => event.sender === win.webContents;
    ipcMain.handle('activation:state', (event) => { if (!owns(event)) throw new Error('请求来源无效。'); return activationState(); });
    ipcMain.handle('activation:submit', async (event, code) => {
      if (!owns(event)) throw new Error('请求来源无效。');
      const result = await activate(code);
      setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 600);
      return result;
    });
    win.on('closed', () => {
      ipcMain.removeHandler('activation:state'); ipcMain.removeHandler('activation:submit');
      if (activationState().active) resolve(); else { quitting = true; app.quit(); }
    });
    win.loadFile(path.join(__dirname, 'ui', 'activation.html'));
    win.once('ready-to-show', () => { win.show(); win.focus(); });
    // Test hook: type the code like a user would, to check the hand-over to the main window.
    if (TEST && process.env.XJ_AUTO_CODE) win.webContents.once('did-finish-load', () => setTimeout(() => win.webContents.executeJavaScript(
      `document.getElementById('code').value = ${JSON.stringify(process.env.XJ_AUTO_CODE)}; document.getElementById('form').requestSubmit();`).catch(() => {}), 800));
  });
}

// ---------- tasks ----------
const tasks = new Map();         // taskId -> task (public fields + private)
const cancels = new Map();       // taskId -> cancel function
const activeTasks = new Set();   // keeps retries from overlapping cleanup of a canceled attempt
const parsed = new Map();        // parseId -> parsed info (keeps stream URLs out of the renderer's hands)
const tasksFile = () => path.join(app.getPath('userData'), 'tasks.json');
const publicTask = (t) => ({
  taskId: t.taskId, title: t.title, author: t.author, platform: t.platform, platformName: t.platformName, thumbnail: t.thumbnail,
  label: t.label, codec: t.choice?.codec || t.codec || '', status: t.status, phase: t.phase, downloaded: t.downloaded, total: t.total, speed: t.speed,
  file: t.file, error: t.error, createdAt: t.createdAt, url: t.url, resumable: canResume(t), engine: t.engine, album: t.song?.album || '',
});
// A task can be resumed/retried if we can rebuild its download source from the saved fields.
function canResume(t) {
  if (!['error', 'canceled', 'paused'].includes(t.status)) return false;
  if (t.engine === 'music') return Boolean(t.song);
  if (t.engine === 'ytdlp') return Boolean(t.url && (t.format || t.choice));
  return Boolean(t.url && (t.choice || t.choiceSel));
}
// Enough to rebuild and resume a download after a restart (no expiring stream URLs are stored).
const storedTask = (t) => ({
  taskId: t.taskId, title: t.title, author: t.author, id: t.id, platform: t.platform, platformName: t.platformName, thumbnail: t.thumbnail,
  label: t.label, codec: t.choice?.codec || t.codec || '', status: t.status, downloaded: t.downloaded, total: t.total,
  file: t.file, error: t.error, createdAt: t.createdAt, url: t.url, engine: t.engine, duration: t.duration || 0,
  format: t.engine === 'ytdlp' ? (t.format || t.choice?.format || '') : '',
  song: t.engine === 'music' ? t.song : undefined, quality: t.quality, musicOutput: t.musicOutput,
  choiceSel: t.choice ? { height: t.choice.height || 0, codec: t.choice.codec || '', audio: !!t.choice.audio, images: !!t.choice.images } : t.choiceSel || null,
});
let saveTimer;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const list = [...tasks.values()].slice(-400).map(storedTask);
    await mkdir(path.dirname(tasksFile()), { recursive: true }).catch(() => {});
    await writeFile(tasksFile() + '.tmp', JSON.stringify(list)).then(() => rename(tasksFile() + '.tmp', tasksFile())).catch(() => {});
  }, 400);
}
let tasksLoaded = false;
async function loadTasks() {
  tasksLoaded = true;
  try {
    for (const t of JSON.parse(await readFile(tasksFile(), 'utf8'))) {
      // Anything that was mid-flight when the app last closed is marked paused so it can resume.
      const status = ['running', 'queued', 'paused'].includes(t.status) ? 'paused' : t.status;
      const phase = status === 'paused' ? 'paused' : (t.status === 'done' ? 'done' : t.status);
      tasks.set(t.taskId, { ...t, status, phase, speed: 0, restored: true });
    }
  } catch {}
}
let lastEmit = 0;
function emit(task, force) {
  const now = Date.now();
  if (!force && now - (task.lastEmit || 0) < 250) return;
  task.lastEmit = now; lastEmit = now;
  if (main && !main.isDestroyed()) main.webContents.send('task:update', publicTask(task));
}

function pump() {
  const limit = getSettings().concurrency;
  const next = [...tasks.values()].filter((t) => t.status === 'queued' && !activeTasks.has(t.taskId)).slice(0, Math.max(0, limit - activeTasks.size));
  next.forEach(start);
}

// For a resumed/restored task, rebuild the download source: yt-dlp needs only url + format (it
// continues its own .part file); the in-page parsers need fresh, non-expired stream URLs.
async function resolveSource(task) {
  if (task.engine === 'ytdlp') {
    if (!task.platformRef) task.platformRef = platformOf(task.url);
    if (!task.format && task.choice) task.format = task.choice.format;
    if (!task.format) { const info = await parseLink(task.url); task.format = matchChoice(info, task).format; }
    return;
  }
  if (task.choice && task.choice.streams) return; // fresh choice already in memory
  const platform = platformOf(task.url);
  const info = await sites[platform.id].parse(task.url, { onChallenge: (m) => send('parse:challenge', m) });
  const full = { ...info, platform: platform.id, platformName: platform.name };
  task.choice = matchChoice(full, task);
  task.label = task.choice.label;
  if (!task.thumbnail) task.thumbnail = info.thumbnail;
}
// Pick the choice that matches what the user originally selected (height + codec + kind).
function matchChoice(info, task) {
  const want = task.choiceSel || { height: task.choice?.height, codec: task.codec, audio: task.choice?.audio, images: task.choice?.images };
  const choices = info.choices;
  if (want?.images) return choices.find((c) => c.images) || choices[0];
  if (want?.audio) return choices.find((c) => c.audio) || choices[0];
  const videos = choices.filter((c) => !c.audio && !c.images);
  if (!videos.length) return choices[0];
  const byHeight = videos.filter((c) => c.height === want?.height);
  return (byHeight.find((c) => c.codec === want?.codec) || byHeight[0] || videos.find((c) => c.best) || videos[0]);
}

async function start(task) {
  activeTasks.add(task.taskId);
  task.status = 'running'; task.phase = 'preparing'; task.error = ''; task.speed = 0;
  task.downloaded = 0; task.total = task.choice?.size || task.total || 0;
  emit(task, true);
  const settings = getSettings();
  task.dir = task.engine === 'music' ? musicDir(settings)
    : settings.subfolderByPlatform ? path.join(settings.downloadDir, task.platformName.replace(/\s/g, '')) : settings.downloadDir;
  try {
    await mkdir(task.dir, { recursive: true });
    if (task.engine !== 'music') await resolveSource(task);
    if (task.status !== 'running') return;
    const onProgress = (p) => {
      if (task.status !== 'running') return;
      const phaseChanged = task.phase !== p.phase;
      Object.assign(task, p); emit(task, phaseChanged);
    };
    const register = (fn) => cancels.set(task.taskId, fn);
    const extras = { cover: settings.saveCover, subtitle: settings.saveSubtitle, danmaku: settings.saveDanmaku && task.platform === 'bilibili' };
    let file = task.engine === 'music' ? await downloadMusic(task, onProgress, register)
      : task.engine === 'ytdlp'
      ? await ytdlp.download({ url: task.url, format: task.format, dir: task.dir, platformRef: task.platformRef, extras }, onProgress, register)
      : await native.download(task, onProgress, register);
    if (task.status !== 'running') return;
    if (task.engine !== 'music') file = await postProcess(task, file, settings, onProgress);
    if (task.status !== 'running') return;
    task.status = 'done'; task.phase = 'done'; task.file = file; task.speed = 0; task.error = '';
    if (task.total) task.downloaded = task.total;
    notifyDone(task);
  } catch (error) {
    // A task paused by quitting keeps its paused state so it resumes next launch.
    if (task.status === 'running') { task.status = 'error'; task.phase = 'error'; task.error = String(error.message || error).slice(0, 500); }
  } finally {
    cancels.delete(task.taskId);
    activeTasks.delete(task.taskId);
    emit(task, true); persist(); pump();
  }
}

// ---------- music ----------
const musicDir = (settings) => settings.musicDir || path.join(settings.downloadDir, '音乐');
const MUSIC_REFERER = { netease: 'https://music.163.com/', qq: 'https://y.qq.com/', kugou: 'https://www.kugou.com/', kuwo: 'https://www.kuwo.cn/', migu: 'https://music.migu.cn/' };
const songs = new Map(); // "platform:id" -> song from a search / link, for the download call
const freeSources = new Map();
const songKey = (s) => `${s.platform}:${s.id}`;
function rememberSongs(items) {
  const valid = items.filter((s) => s.id && s.title);
  for (const s of valid) songs.set(songKey(s), s);
  while (songs.size > 3000) songs.delete(songs.keys().next().value);
  return valid.map(({ platform, id, title, artist, album, duration, cover, link, free, unavailable }) => ({
    platform, id, title, artist, album, duration, cover, link, free, unavailable,
    key: `${platform}:${id}`, platformName: songs.get(`${platform}:${id}`)?.sourceName || music.PROVIDERS[platform]?.name || platform,
  }));
}

async function findDownloadableFreeSource(song) {
  const signal = AbortSignal.timeout(15000);
  const tried = new Set();
  const probe = async (candidates) => {
    for (const candidate of candidates) {
      if (signal.aborted || tried.size >= 4) break;
      const key = songKey(candidate);
      if (tried.has(key)) continue;
      tried.add(key);
      try {
        const source = candidate.platform === 'musicdl' ? await music.resolveUrl(candidate, 'standard', signal)
          : await musicEngine.resolve(candidate, 'standard', signal, { anonymous: true });
        const headers = { ...(MUSIC_REFERER[candidate.platform] ? { Referer: MUSIC_REFERER[candidate.platform] } : {}), ...source.headers };
        // Reject short previews before showing the badge. The download also checks the final audio duration.
        if (await native.probeAudio(source.url, headers, signal, candidate.duration * 10000)) return candidate;
      } catch {}
    }
    return null;
  };
  const cached = [...songs.values()].filter((candidate) => music.isFreeAlternative(song, candidate));
  const source = await probe(cached);
  if (source || signal.aborted || tried.size >= 4) return source;
  return probe(await music.findAlternatives(song, { exact: true }));
}
// Stage the original bytes and only publish the selected output after conversion succeeds.
async function downloadMusic(task, onProgress, register) {
  const settings = getSettings();
  const song = task.song;
  const controller = new AbortController();
  register(() => controller.abort());
  const { signal } = controller;
  const format = task.musicOutput === 'mp3' ? 'mp3' : 'wav';
  const quality = task.quality || settings.musicQuality;
  task.codec = format.toUpperCase();
  const base = native.safeName(song.artist ? `${song.artist} - ${song.title}` : song.title, 120);
  const staging = await mkdtemp(path.join(task.dir, '.xj-music-'));
  const file = native.uniquePath(path.join(task.dir, `${base}.${format}`));
  const lyricsFile = file.replace(/\.[^.]+$/, '.lrc');
  let published = false;
  let wroteLyrics = false;
  try {
    const input = path.join(staging, 'source');
    const output = path.join(staging, `output.${format}`);
    const transfer = async (candidate, source) => {
      const referer = MUSIC_REFERER[candidate.platform] ? { Referer: MUSIC_REFERER[candidate.platform] } : {};
      const sourceType = String(source.ext || '').toUpperCase();
      if (sourceType) task.label = `源 ${sourceType}${source.bitrate ? ' · ' + (source.bitrate >= 1000 ? '无损' : source.bitrate + 'k') : ''}`;
      let done = 0, total = 0, lastTick = Date.now(), lastBytes = 0, speed = 0;
      const urls = [...new Set([source.url.replace(/^http:\/\//, 'https://'), source.url])];
      await native.fetchFile(urls, { ...referer, ...source.headers }, input, AbortSignal.any([signal, AbortSignal.timeout(120000)]), (delta, size) => {
        if (!delta) { done = 0; total = size; lastBytes = 0; speed = 0; lastTick = Date.now(); }
        done += delta;
        const now = Date.now();
        if (now - lastTick > 500) { speed = (done - lastBytes) / ((now - lastTick) / 1000); lastTick = now; lastBytes = done; }
        onProgress({ phase: 'downloading', downloaded: done, total, speed });
      });
      onProgress({ phase: 'audio-converting', speed: 0 });
      if (source.decode) await source.decode(input, signal);
      await media.convertAudio(input, output, format, candidate, { tags: settings.embedTags, headers: referer, signal }).catch((error) => {
        signal.throwIfAborted();
        if (['ENOENT', 'AUDIO_INCOMPLETE'].includes(error.code)) throw error;
        throw new Error(`${sourceType || '源'}音频无法转换为 ${format.toUpperCase()}。源文件可能损坏或加密格式暂未支持。`);
      });
    };
    const downloadFrom = async (candidate) => {
      const source = await music.resolveUrl(candidate, quality, signal);
      signal.throwIfAborted();
      try { await transfer(candidate, source); } catch (error) {
        signal.throwIfAborted();
        if (!source.engine || error.code === 'ENOENT') throw error;
        const backup = await music.resolveUrl(candidate, quality, signal, true).catch(() => { throw error; });
        await transfer(candidate, backup);
      }
    };
    let downloadedSong = song;
    try { await downloadFrom(song); } catch (error) {
      signal.throwIfAborted();
      if (error.code === 'ENOENT') throw new Error('缺少 FFmpeg，请重新安装小金下载器。');
      if (song.free) throw error;
      onProgress({ phase: 'music-switching', downloaded: 0, total: 0, speed: 0 });
      const alternatives = await music.findAlternatives(song, { exact: true });
      const verified = freeSources.get(songKey(song));
      if (verified?.source && verified.expires > Date.now()) {
        const index = alternatives.findIndex((candidate) => songKey(candidate) === songKey(verified.source));
        if (index >= 0) alternatives.splice(index, 1);
        alternatives.unshift(verified.source);
      }
      signal.throwIfAborted();
      for (const candidate of alternatives.slice(0, 4)) {
        try {
          await downloadFrom(candidate);
          downloadedSong = candidate;
          task.label = `${music.PROVIDERS[candidate.platform].name}音源 · ${task.label}`;
          break;
        } catch (failure) {
          signal.throwIfAborted();
          if (failure.code === 'ENOENT') throw new Error('缺少 FFmpeg，请重新安装小金下载器。');
        }
      }
      if (downloadedSong === song) throw new Error(`${error.message} 暂未找到可下载的同版本音源。`);
    }
    const lrc = settings.saveLyrics ? await music.lyricsOf(downloadedSong, signal) : '';
    signal.throwIfAborted();
    await rename(output, file);
    published = true;
    if (lrc.trim() && !signal.aborted) {
      wroteLyrics = await writeFile(lyricsFile, lrc, { encoding: 'utf8', flag: 'wx' }).then(() => true, () => false);
    }
    return file;
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    try {
      if (published && signal.aborted) {
        await rm(file, { force: true }).catch(() => {});
        if (wroteLyrics) await rm(lyricsFile, { force: true }).catch(() => {});
        signal.throwIfAborted();
      }
    } finally { native.releasePath(file); }
  }
}
function queueSong(song, quality, musicOutput) {
  const task = {
    taskId: randomUUID(), id: song.id, title: song.title, author: song.artist, platform: song.platform,
    platformName: music.PROVIDERS[song.platform]?.name || song.platform, thumbnail: song.cover, url: song.link, engine: 'music',
    song: { ...song }, quality, musicOutput, codec: musicOutput.toUpperCase(), label: { lossless: '无损优先', high: '高品质', standard: '标准' }[quality] || '', duration: song.duration || 0,
    status: 'queued', phase: 'queued', downloaded: 0, total: 0, speed: 0, createdAt: Date.now(),
  };
  tasks.set(task.taskId, task);
  emit(task, true);
  return task;
}

// Save the cover (native platforms — yt-dlp writes its own) and optionally re-encode to H.264.
async function postProcess(task, file, settings, onProgress) {
  if (!file || task.choice?.images || task.engine === 'music') return file;
  if (settings.saveCover && task.engine === 'native' && task.thumbnail) {
    await media.saveCover(task.thumbnail, task.choice?.headers || {}, file).catch(() => {});
  }
  const codec = task.choice?.codec || task.codec || '';
  if (settings.transcodeH264 && media.NEEDS_TRANSCODE.has(codec)) {
    onProgress({ phase: 'transcoding', downloaded: 0, total: 0, speed: 0 });
    const register = (fn) => cancels.set(task.taskId, fn);
    file = await media.transcodeToH264(file, task.duration || 0, (ratio) => onProgress({ phase: 'transcoding', downloaded: Math.round(ratio * 100), total: 100, speed: 0 }), register);
    task.codec = 'H.264';
    if (task.choice) task.choice.codec = 'H.264';
  }
  return file;
}

function notifyDone(task) {
  if (!getSettings().notifyOnDone || !Notification.isSupported()) return;
  const note = new Notification({ title: '下载完成', body: task.title, icon: ICON, silent: false });
  note.on('click', () => { if (task.file && existsSync(task.file)) shell.showItemInFolder(task.file); showMain(); });
  note.show();
}

// Parse a link into full info (with stream URLs) kept in `parsed`; returns the stored entry.
async function parseLink(text) {
  const url = extractUrl(text);
  if (!url) throw new Error('没有识别到链接，请粘贴视频的分享链接或网址。');
  const platform = platformOf(url);
  if (!platform) throw new Error('链接格式不正确。');
  let info;
  const onChallenge = (message) => send('parse:challenge', message);
  if (platform.engine === 'native') info = { ...(await sites[platform.id].parse(url, { onChallenge })), engine: 'native', platform: platform.id, platformName: platform.name };
  else {
    try { info = await ytdlp.parse(url, platform); }
    catch (error) {
      if (!platform.login || !/Sign in to confirm|not a bot|login required|requires authentication|需要登录|请先登录/i.test(error.message)) throw error;
      const signedIn = (await loginStatus())[platform.id];
      if (signedIn && platform.id !== 'youtube') throw error;
      if (signedIn) onChallenge('YouTube 登录信息可能已过期，正在自动刷新…');
      if (signedIn && await refreshYoutubeLogin()) {
        info = await ytdlp.parse(url, platform).catch((e) => { throw /not a bot/i.test(e.message) ? new Error('已登录并刷新过登录信息，但 YouTube 仍然拦截当前网络。请切换代理节点后重试。') : e; });
      } else {
        onChallenge(platform.id === 'youtube' ? 'YouTube 要求登录后才能解析：请在打开的浏览器中登录，完成后会自动继续解析'
          : `${platform.name} 要求登录后才能解析：请在弹出的窗口中登录，登录完成后关闭窗口即可自动继续`);
        const loginError = await openLogin(platform).then(() => null, (e) => e);
        // 等待期间也可能改用导入登录好了，所以先看结果
        if (!(await loginStatus())[platform.id]) throw loginError || new Error(`没有检测到 ${platform.name} 登录，已取消解析。`);
        info = await ytdlp.parse(url, platform);
      }
    }
  }
  const HINTS = { bilibili: '登录 B 站后可下载 1080P 高码率，大会员账号可下载 4K / HDR / 杜比视界。', youtube: '登录 YouTube 后可减少「确认不是机器人」的拦截。' };
  if (HINTS[platform.id] && !(await loginStatus())[platform.id]) info.hint = HINTS[platform.id];
  const parseId = randomUUID();
  const stored = { ...info, parseId, platformRef: platform };
  parsed.set(parseId, stored);
  if (parsed.size > 50) parsed.delete(parsed.keys().next().value);
  return stored;
}
// Strip stream URLs before handing a parse result to the renderer.
const publicParse = (info) => ({
  parseId: info.parseId, url: info.url, title: info.title, author: info.author, duration: info.duration, thumbnail: info.thumbnail,
  platform: info.platform, platformName: info.platformName, engine: info.engine, hint: info.hint || '',
  choices: info.choices.map(({ id, label, detail, size, best, audio, images, codec, height, res }) =>
    ({ id, label, detail, size, codec: codec || '', height: res || height || 0, best: !!best, audio: !!audio, images: !!images })),
});

// ---------- IPC ----------
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!main || event.sender !== main.webContents) throw new Error('请求来源无效。');
    return fn(...args);
  });
}

function registerIpc() {
  handle('app:info', async () => ({ version, platforms: PLATFORMS.map(({ id, name, engine }) => ({ id, name, engine })),
    musicPlatforms: MUSIC_PLATFORMS.map(({ id, name }) => ({ id, name })) }));

  // ---- music workspace ----
  handle('music:search', async (platform, keyword, page) => {
    const r = await music.search(platform, String(keyword || ''), Math.max(1, Number(page) || 1));
    return { ...r, items: rememberSongs(r.items) };
  });
  handle('music:link', async (text) => {
    const url = extractUrl(text);
    if (!url) throw new Error('没有识别到链接。');
    const r = await music.parseMusicLink(url);
    if (!r) throw new Error('请输入网易云音乐、QQ 音乐、酷狗、酷我或咪咕音乐的链接。');
    if (!r.items.length) throw new Error('链接里没有找到可识别的歌曲。');
    return { ...r, items: rememberSongs(r.items) };
  });
  handle('music:match', async (line, platform) => {
    const song = await music.matchLine(line, platform || 'auto');
    return rememberSongs([song])[0];
  });
  handle('music:alternatives', async (key) => {
    const song = songs.get(key);
    if (!song) throw new Error('搜索结果已过期，请重新搜索。');
    return rememberSongs(await music.findAlternatives(song));
  });
  handle('music:freeSource', async (key) => {
    const song = songs.get(key);
    if (!song || song.free || song.duration < 60) return null;
    let entry = freeSources.get(key);
    if (!entry || entry.expires <= Date.now()) {
      entry = { expires: Date.now() + 180000, source: null };
      entry.check = findDownloadableFreeSource(song).catch(() => null).then((source) => { entry.source = source; return source; });
      freeSources.delete(key);
      freeSources.set(key, entry);
      if (freeSources.size > 250) freeSources.delete(freeSources.keys().next().value);
    }
    const source = await entry.check;
    return source ? { platformName: music.PROVIDERS[source.platform].name } : null;
  });
  handle('music:preview', async (key) => {
    const song = songs.get(key);
    if (!song) throw new Error('搜索结果已过期，请重新搜索。');
    const source = await music.resolveUrl(song, 'standard', AbortSignal.timeout(20000));
    if (source.decode) throw new Error('这首歌是加密音源，下载后才能播放。');
    const referer = MUSIC_REFERER[song.platform] ? { Referer: MUSIC_REFERER[song.platform] } : {};
    return clip.openRemote(source.url, { 'User-Agent': require('./sites/sniffer.cjs').DESKTOP_UA, ...referer, ...source.headers });
  });
  handle('video:preview', async (url) => openVideoPreview(url));
  handle('music:download', async (keys, quality, output) => {
    const settings = getSettings();
    const q = ['lossless', 'high', 'standard'].includes(quality) ? quality : settings.musicQuality;
    const format = ['wav', 'mp3'].includes(output) ? output : (settings.musicOutput === 'mp3' ? 'mp3' : 'wav');
    const queued = [];
    for (const key of [].concat(keys || [])) { const s = songs.get(key); if (s) queued.push(publicTask(queueSong(s, q, format))); }
    if (!queued.length) throw new Error('搜索结果已过期，请重新搜索。');
    persist(); pump();
    return queued;
  });
  handle('music:openDir', async () => { const dir = musicDir(getSettings()); await mkdir(dir, { recursive: true }); await shell.openPath(dir); });
  handle('music:chooseDir', async () => {
    const result = await dialog.showOpenDialog(main, { title: '选择音乐保存位置', defaultPath: musicDir(getSettings()), properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return getSettings();
    return saveSettings({ musicDir: result.filePaths[0] });
  });

  handle('parse', async (text) => { parsing++; try { return publicParse(await parseLink(text)); } finally { parsing--; } });
  handle('video:search', searchVideos);

  // Batch: expand a playlist / collection / author page into its video links.
  handle('batch:expand', async (text) => {
    const url = extractUrl(text);
    const platform = url && platformOf(url);
    if (!platform) throw new Error('链接格式不正确。');
    parsing++;
    try {
      if (author.isAuthorPage(url, platform.id)) return await author.expandAuthor(url, platform, { onProgress: (n) => send('batch:expandProgress', n) });
      if (platform.engine !== 'ytdlp') throw new Error(`${platform.name}只能展开作者主页，请粘贴作者主页链接。`);
      return await ytdlp.listEntries(url, platform);
    } finally { parsing--; }
  });

  handle('download', async (parseId, choiceId) => {
    const info = parsed.get(parseId);
    if (!info) throw new Error('解析结果已过期，请重新解析。');
    const choice = info.choices.find((c) => c.id === choiceId) || info.choices[0];
    const task = {
      taskId: randomUUID(), id: info.id, title: info.title, author: info.author, platform: info.platform, platformName: info.platformName,
      thumbnail: info.thumbnail, url: info.url, engine: info.engine, platformRef: info.platformRef, choice, label: choice.label,
      codec: choice.codec || '', duration: info.duration || 0, format: info.engine === 'ytdlp' ? choice.format : '',
      status: 'queued', phase: 'queued', downloaded: 0, total: choice.size || 0, speed: 0, createdAt: Date.now(),
    };
    tasks.set(task.taskId, task);
    emit(task, true); pump();
    return publicTask(task);
  });

  handle('tasks', async () => [...tasks.values()].map(publicTask));
  handle('task:cancel', async (id) => {
    const task = tasks.get(id);
    if (!task) return;
    if (task.status === 'running' || task.status === 'queued') {
      task.status = 'canceled'; task.phase = 'canceled';
      cancels.get(id)?.();
      emit(task, true); persist(); pump();
    }
  });
  handle('task:retry', async (id) => {
    const task = tasks.get(id);
    if (!task) return;
    if (!canResume(task)) throw new Error('这条记录无法继续，请重新解析链接后下载。');
    // Re-parse happens in start(); clear the stale in-memory choice for native so it is refreshed.
    if (task.restored && task.engine === 'native') task.choice = null;
    task.status = 'queued'; task.phase = 'queued'; task.error = ''; task.restored = false;
    emit(task, true); pump();
  });
  handle('task:remove', async (id) => {
    const task = tasks.get(id);
    if (task && (task.status === 'running' || task.status === 'queued')) { task.status = 'canceled'; cancels.get(id)?.(); }
    tasks.delete(id); persist();
  });
  handle('task:clear', async (kind) => {
    const inKind = (t) => !kind || (kind === 'music' ? t.engine === 'music' : t.engine !== 'music');
    for (const [id, t] of tasks) if (['done', 'error', 'canceled'].includes(t.status) && inKind(t)) tasks.delete(id);
    persist();
  });
  handle('file:open', async (file) => {
    if (!file || !existsSync(file)) throw new Error('文件不存在，可能已被移动或删除。');
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
  });
  handle('file:reveal', async (file) => {
    if (file && existsSync(file)) {
      shell.showItemInFolder(file);
      return;
    }
    const dir = getSettings().downloadDir;
    await mkdir(dir, { recursive: true });
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
  });
  // ---------- 剪辑 ----------
  handle('clip:choose', async (kind) => {
    const video = kind === 'video';
    const result = await dialog.showOpenDialog(main, { title: video ? '选择要剪辑的视频' : '选择要剪辑的音频',
      defaultPath: video ? getSettings().downloadDir : musicDir(getSettings()), properties: ['openFile'],
      filters: [video ? { name: '视频', extensions: clip.VIDEO_EXT } : { name: '音频', extensions: clip.AUDIO_EXT }, { name: '所有文件', extensions: ['*'] }] });
    return result.canceled || !result.filePaths[0] ? null : clip.openFile(result.filePaths[0]);
  });
  handle('clip:waveform', async (token) => clip.waveform(token));
  let cancelClip = null;
  handle('clip:cut', async (token, start, end, accurate) => {
    if (cancelClip) throw new Error('已有剪辑正在进行。');
    try {
      return await clip.cut(token, start, end, { accurate, onProgress: (p) => send('clip:progress', p), register: (fn) => { cancelClip = fn; } });
    } finally { cancelClip = null; }
  });
  handle('clip:cancel', async () => { cancelClip?.(); });
  handle('clipboard:read', async () => clipboard.readText().slice(0, 4000));

  handle('settings:get', async () => getSettings());
  handle('settings:set', async (patch) => { const s = await saveSettings(patch || {}); pump(); return s; });
  handle('settings:chooseDir', async () => {
    const result = await dialog.showOpenDialog(main, { title: '选择视频保存位置', defaultPath: getSettings().downloadDir, properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return getSettings();
    return saveSettings({ downloadDir: result.filePaths[0] });
  });

  handle('login:status', async () => loginStatus());
  handle('login:open', async (id) => {
    const platform = [...PLATFORMS, ...MUSIC_PLATFORMS].find((p) => p.id === id);
    if (!platform) throw new Error('未知平台。');
    await openLogin(platform);
    return loginStatus();
  });
  // YouTube 登录：打开真正的浏览器，或从用户的浏览器导入；取消选择文件时返回 null
  handle('login:importYoutube', async (source, pasted) => {
    if (source === 'browser') {
      await openLogin(PLATFORMS.find((p) => p.id === 'youtube'));
      return loginStatus();
    }
    let content;
    if (source === 'firefox') content = await cookieImport.readFirefox(await tools.ensureYtdlp());
    else if (source === 'paste') content = String(pasted || '').slice(0, 10 * 1024 * 1024);
    else {
      const result = await dialog.showOpenDialog(main, { title: '选择 Cookie 文件（格式自动识别）', defaultPath: app.getPath('downloads'), properties: ['openFile'],
        filters: [{ name: '所有文件', extensions: ['*'] }, { name: '常见 Cookie 文件', extensions: ['txt', 'json', 'csv', 'har', 'sqlite'] }] });
      if (result.canceled || !result.filePaths[0]) return null;
      content = await cookieImport.readCookiesFile(result.filePaths[0]);
    }
    await replaceLogin('youtube', await cookieImport.importCookies(content));
    return loginStatus();
  });
  handle('login:youtubeAction', async (action) => { if (/^(finish|retry|cancel|use:\w+)$/.test(action)) await youtubeLogin?.(action); });
  handle('login:youtubeBrowsers', async () => (await browserLogin.installed()).map(({ id, name }) => ({ id, name })));
  handle('login:clear', async (id) => {
    await clearLogin(id);
    if (id === 'youtube') youtubeRefreshedAt = 0;
    if (id === 'youtube') await browserLogin.clear(browserLoginDir()).catch(() => { throw new Error('软件内已退出，但登录窗口还开着，浏览器里的登录没有清除。请关闭窗口，重新登录后再退出。'); });
    return loginStatus();
  });

  handle('engine:info', async () => {
    const exe = await tools.ensureYtdlp().catch(() => '');
    return { ytdlp: exe ? await tools.version(exe) : '', ffmpeg: existsSync(tools.ffmpeg()), music: existsSync(tools.musicEngine()), musicVersion: tools.musicEngineInfo().version, runtime: tools.jsRuntime().arg.split(':')[0] };
  });
  handle('engine:update', async () => engineUpdate.run({ isBusy, manual: true }));
  handle('engine:status', async () => engineUpdate.status());
  handle('engine:updateMusic', async () => musicEngineUpdate.run({ isBusy: isMusicBusy, manual: true }));
  handle('engine:musicStatus', async () => musicEngineUpdate.status());
  handle('musicdl:update', async () => musicdl.prepare({ manual: true }));
  handle('musicdl:status', async () => musicdl.status());
  handle('update:check', async () => appUpdate.check());
  handle('update:install', async () => appUpdate.install((p) => send('update:progress', p)));
  handle('open:external', async (url) => { if (/^https:\/\//.test(url)) await shell.openExternal(url); });
}

const send = (channel, payload) => { if (main && !main.isDestroyed()) main.webContents.send(channel, payload); };
let parsing = 0;
const isBusy = () => parsing > 0 || [...tasks.values()].some((t) => t.status === 'running' && t.engine === 'ytdlp');
const isMusicBusy = () => [...tasks.values()].some((t) => t.status === 'running' && t.engine === 'music');

// Startup maintenance: refresh the engine silently, then look for a new app version.
async function startupUpdates() {
  appUpdate.cleanupStale().catch(() => {});
  engineUpdate.onStatus((s) => send('engine:status', s));
  musicEngineUpdate.onStatus((s) => send('engine:status', s));
  musicdl.onStatus((s) => send('engine:status', s));
  if (getSettings().musicdlEnabled) musicdl.prepare().catch(() => {}); // 后台安装或升级，不阻塞其他更新
  // 视频引擎和音乐引擎每次启动都检查更新，互不影响
  await Promise.all([engineUpdate.run({ isBusy }), musicEngineUpdate.run({ isBusy: isMusicBusy })]);
  if (!getSettings().autoCheckUpdate) return;
  const update = await appUpdate.check().catch(() => null);
  if (update) send('update:available', update);
}

// A normal browser window on the shared site session: what the user signs in to here is
// what the parsers and yt-dlp use for higher quality or restricted videos.
const openLogins = new Map();
// One sign-in window per platform: parallel batch parses wait on the same window.
// 试看：在独立窗口里打开播放页。B 站用官方外链播放器，其他平台打开作品页
let previewWindow = null;
function openVideoPreview(url) {
  const link = new URL(url);
  if (!['https:', 'http:'].includes(link.protocol)) throw new Error('视频地址无效。');
  const bvid = link.hostname.endsWith('bilibili.com') && link.pathname.match(/\/video\/(BV\w+)/)?.[1];
  const target = bvid ? `https://player.bilibili.com/player.html?bvid=${bvid}&autoplay=1&high_quality=1` : link.href;
  if (!previewWindow || previewWindow.isDestroyed()) {
    previewWindow = new BrowserWindow({ parent: main, width: 960, height: 600, title: '试看 · 小金下载器', icon: ICON, autoHideMenuBar: true,
      webPreferences: { partition: SITE_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    previewWindow.webContents.setUserAgent(require('./sites/sniffer.cjs').DESKTOP_UA);
    previewWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    previewWindow.on('page-title-updated', (e) => { e.preventDefault(); });
  }
  previewWindow.loadURL(target);
  previewWindow.show();
  previewWindow.focus();
}

// Google 不允许在内嵌窗口登录，YouTube 的所有登录入口都改为打开电脑上真正的浏览器
const browserLoginDir = () => path.join(app.getPath('userData'), 'browser-login');
let youtubeLogin = null; // 正在进行的登录，接收界面操作：finish（已登录，继续）、retry、use:浏览器、cancel
async function loginYoutube() {
  let browserId, controls = null, wanted = '', wake = null;
  youtubeLogin = (action) => {
    if (action === 'finish') return controls?.finish();
    wanted = action;
    wake?.();
    return controls?.cancel();
  };
  try {
    for (;;) {
      try {
        const cookies = cookieImport.youtubeCookies(await browserLogin.loginYoutube(browserLoginDir(), getSettings(), {
          browserId,
          onOpen: (c) => { controls = c; if (wanted) c.cancel(); else send('login:youtube', { phase: 'waiting' }); },
          onClosing: () => send('login:youtube', { phase: 'reading' }),
        }));
        if (wanted !== 'cancel') { await replaceLogin('youtube', cookies); return; }
      } catch (error) {
        controls = null;
        // 失败后不结束，留在弹窗里让用户重试或换一种方式
        if (!wanted) {
          send('login:youtube', { phase: 'failed', message: error.message });
          await new Promise((resolve) => { wake = resolve; });
          wake = null;
        }
      }
      if (wanted === 'cancel') throw new Error('已取消登录。');
      if (wanted.startsWith('use:')) browserId = wanted.slice(4);
      wanted = '';
    }
  } finally { youtubeLogin = null; send('login:youtube', { phase: 'end' }); }
}

// 多个解析同时遇到过期时只刷新一次；刚刷新过就不再重复
let youtubeRefresh = null, youtubeRefreshedAt = 0;
function refreshYoutubeLogin() {
  if (Date.now() - youtubeRefreshedAt < 10 * 60000) return Promise.resolve(true);
  youtubeRefresh ||= (async () => {
    const cookies = await browserLogin.refreshYoutube(browserLoginDir(), getSettings());
    if (!cookies) return false;
    await replaceLogin('youtube', cookieImport.youtubeCookies(cookies));
    youtubeRefreshedAt = Date.now();
    return true;
  })().catch(() => false).finally(() => { youtubeRefresh = null; });
  return youtubeRefresh;
}

function openLogin(platform) {
  if (openLogins.has(platform.id)) return openLogins.get(platform.id);
  const pending = (platform.id === 'youtube' ? loginYoutube() : showLogin(platform)).finally(() => openLogins.delete(platform.id));
  openLogins.set(platform.id, pending);
  return pending;
}
function showLogin(platform) {
  return new Promise((resolve) => {
    const win = new BrowserWindow({ parent: main, width: 1100, height: 780, title: `登录 ${platform.name} · 登录完成后关闭此窗口即可`, icon: ICON, autoHideMenuBar: true,
      webPreferences: { partition: SITE_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    win.webContents.setUserAgent(require('./sites/sniffer.cjs').DESKTOP_UA);
    win.webContents.setWindowOpenHandler(({ url }) => { win.loadURL(url); return { action: 'deny' }; });
    win.on('page-title-updated', (e) => { e.preventDefault(); });
    win.on('closed', resolve);
    win.loadURL(platform.login);
  });
}

function showMain() {
  if (!main || main.isDestroyed()) { createMain(); return; }
  if (main.isMinimized()) main.restore();
  main.show(); main.focus();
}

let tray = null;
function createTray() {
  if (tray) return;
  try { tray = new Tray(ICON); } catch { return; }
  tray.setToolTip('小金下载器');
  const menu = Menu.buildFromTemplate([
    { label: '显示主界面', click: showMain },
    { label: '打开下载文件夹', click: () => { mkdir(getSettings().downloadDir, { recursive: true }).then(() => shell.openPath(getSettings().downloadDir)); } },
    { type: 'separator' },
    { label: '退出小金下载器', click: () => realQuit() },
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', showMain);
  tray.on('click', showMain);
}

// Mark unfinished downloads as paused and write the list to disk right away (the app is
// about to exit, so the debounced save would not get a chance to run). They resume next launch.
function pauseAllForQuit() {
  if (!tasksLoaded) return; // nothing loaded yet: never overwrite the saved list with an empty one
  for (const t of tasks.values()) if (t.status === 'running' || t.status === 'queued') { t.status = 'paused'; t.phase = 'paused'; t.speed = 0; }
  clearTimeout(saveTimer);
  try {
    require('node:fs').mkdirSync(path.dirname(tasksFile()), { recursive: true });
    require('node:fs').writeFileSync(tasksFile(), JSON.stringify([...tasks.values()].slice(-400).map(storedTask)));
  } catch {}
}

// A real quit: pause downloads (they resume next launch) and let the app exit.
function realQuit() {
  quitting = true;
  pauseAllForQuit();
  for (const fn of cancels.values()) try { fn(); } catch {}
  if (main && !main.isDestroyed()) main.close();
  app.quit();
}

function createMain() {
  mainOpened = true;
  main = new BrowserWindow({ width: 1180, height: 800, minWidth: 900, minHeight: 620, title: '小金下载器', icon: ICON, show: false,
    backgroundColor: '#f4f8fb', autoHideMenuBar: true,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#f4f8fb', symbolColor: '#395c72', height: 40 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged || TEST } });
  secureWindow(main);
  main.loadFile(path.join(__dirname, 'ui', 'index.html'));
  main.once('ready-to-show', () => { main.show(); main.focus(); });
  if (TEST && process.env.XJ_SHOT) main.webContents.once('did-finish-load', () => require(path.resolve(__dirname, '..', process.env.XJ_SHOT_SCRIPT || 'tests/shot.cjs'))(main, process.env.XJ_SHOT, () => { quitting = true; app.quit(); }));
  main.on('close', (event) => {
    if (quitting) { pauseAllForQuit(); for (const fn of cancels.values()) try { fn(); } catch {} return; }
    // Default: closing the window hides to the tray and keeps downloading in the background.
    if (getSettings().closeToTray && !TEST) {
      event.preventDefault();
      main.hide();
      if (!trayHintShown) { trayHintShown = true; notifyTrayHint(); }
      return;
    }
    const running = [...tasks.values()].some((t) => t.status === 'running' || t.status === 'queued');
    if (running) {
      const detail = getSettings().autoResume ? '未完成的任务会在下次启动时自动继续下载。' : '未完成的任务会暂停，下次可在「下载任务」里点继续。';
      const choice = dialog.showMessageBoxSync(main, { type: 'question', buttons: ['退出', '继续下载'], defaultId: 1, cancelId: 1, title: '小金下载器', message: '还有任务正在下载，确定要退出吗？', detail });
      if (choice === 1) { event.preventDefault(); return; }
    }
    quitting = true;
    pauseAllForQuit();
    for (const fn of cancels.values()) try { fn(); } catch {}
  });
  main.on('closed', () => { main = null; });
}

let trayHintShown = false;
function notifyTrayHint() {
  if (!Notification.isSupported()) return;
  const note = new Notification({ title: '小金下载器仍在后台运行', body: '下载会继续进行。点击托盘图标可重新打开，或在设置里改为关闭即退出。', icon: ICON });
  note.on('click', showMain);
  note.show();
}

app.on('second-instance', showMain);
app.on('activate', showMain);
app.on('before-quit', () => { if (!quitting) { quitting = true; pauseAllForQuit(); } });
// While switching from the activation window to the main window there is briefly no window
// open; only quit once the main window existed (or activation was abandoned).
let mainOpened = false;
// Between the activation window closing and the main window opening there is briefly no window at
// all (and settings are not loaded yet): that moment must not count as "the user closed everything".
app.on('window-all-closed', () => { if (quitting || (mainOpened && !getSettings().closeToTray)) app.quit(); });

app.whenReady().then(async () => {
  await loadActivation().catch(() => {}); // a read error must never block startup; it just means not activated
  if ((!TEST || process.env.XJ_FORCE_ACTIVATION) && !activationState().active) await requireActivation();
  if (quitting) return;
  await loadSettings();
  await loadTasks();
  clip.handleProtocol();
  registerIpc();
  await engineUpdate.applyStaged();
  await musicEngineUpdate.applyStaged().catch(() => {});
  createMain();
  createTray();
  // Continue anything that was still downloading when the app last closed.
  if (getSettings().autoResume) {
    for (const t of tasks.values()) if (t.status === 'paused' && canResume(t)) { t.status = 'queued'; t.phase = 'queued'; t.restored = t.engine === 'native' ? t.restored : false; }
    pump();
  }
  main.webContents.once('did-finish-load', () => setTimeout(() => startupUpdates().catch(() => {}), 4000));
});
