const { app, BrowserWindow, Menu, Tray, Notification, dialog, ipcMain, shell, clipboard } = require('electron');
const { mkdir, readFile, rename, writeFile } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const { activate, activationState, loadActivation } = require('./activation.cjs');
const { loadSettings, getSettings, saveSettings } = require('./settings.cjs');
const { PLATFORMS, extractUrl, platformOf, loginStatus, clearLogin, SITE_PARTITION } = require('./platforms.cjs');
const ytdlp = require('./ytdlp.cjs');
const native = require('./downloader.cjs');
const tools = require('./tools.cjs');
const media = require('./media.cjs');
const engineUpdate = require('./engine-update.cjs');
const appUpdate = require('./app-update.cjs');
const author = require('./sites/author.cjs');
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
const parsed = new Map();        // parseId -> parsed info (keeps stream URLs out of the renderer's hands)
const tasksFile = () => path.join(app.getPath('userData'), 'tasks.json');
const publicTask = (t) => ({
  taskId: t.taskId, title: t.title, author: t.author, platform: t.platform, platformName: t.platformName, thumbnail: t.thumbnail,
  label: t.label, codec: t.choice?.codec || t.codec || '', status: t.status, phase: t.phase, downloaded: t.downloaded, total: t.total, speed: t.speed,
  file: t.file, error: t.error, createdAt: t.createdAt, url: t.url, resumable: canResume(t),
});
// A task can be resumed/retried if we can rebuild its download source from the saved fields.
function canResume(t) {
  if (!['error', 'canceled', 'paused'].includes(t.status)) return false;
  if (t.engine === 'ytdlp') return Boolean(t.url && (t.format || t.choice));
  return Boolean(t.url && (t.choice || t.choiceSel));
}
// Enough to rebuild and resume a download after a restart (no expiring stream URLs are stored).
const storedTask = (t) => ({
  taskId: t.taskId, title: t.title, author: t.author, id: t.id, platform: t.platform, platformName: t.platformName, thumbnail: t.thumbnail,
  label: t.label, codec: t.choice?.codec || t.codec || '', status: t.status, downloaded: t.downloaded, total: t.total,
  file: t.file, error: t.error, createdAt: t.createdAt, url: t.url, engine: t.engine, duration: t.duration || 0,
  format: t.engine === 'ytdlp' ? (t.format || t.choice?.format || '') : '',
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
  const running = [...tasks.values()].filter((t) => t.status === 'running').length;
  const next = [...tasks.values()].filter((t) => t.status === 'queued').slice(0, Math.max(0, limit - running));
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
  task.status = 'running'; task.phase = 'preparing'; task.error = ''; task.speed = 0;
  task.downloaded = 0; task.total = task.choice?.size || task.total || 0;
  emit(task, true);
  const settings = getSettings();
  task.dir = settings.subfolderByPlatform ? path.join(settings.downloadDir, task.platformName.replace(/\s/g, '')) : settings.downloadDir;
  try {
    await mkdir(task.dir, { recursive: true });
    await resolveSource(task);
    if (task.status === 'canceled') return;
    const onProgress = (p) => { Object.assign(task, p); emit(task, p.phase === 'merging' || p.phase === 'transcoding'); };
    const register = (fn) => cancels.set(task.taskId, fn);
    const extras = { cover: settings.saveCover, subtitle: settings.saveSubtitle, danmaku: settings.saveDanmaku && task.platform === 'bilibili' };
    let file = task.engine === 'ytdlp'
      ? await ytdlp.download({ url: task.url, format: task.format, dir: task.dir, platformRef: task.platformRef, extras }, onProgress, register)
      : await native.download(task, onProgress, register);
    if (task.status === 'canceled') return;
    file = await postProcess(task, file, settings, onProgress);
    task.status = 'done'; task.phase = 'done'; task.file = file; task.speed = 0; task.error = '';
    if (task.total) task.downloaded = task.total;
    notifyDone(task);
  } catch (error) {
    // A task paused by quitting keeps its paused state so it resumes next launch.
    if (!['canceled', 'paused'].includes(task.status)) { task.status = 'error'; task.phase = 'error'; task.error = String(error.message || error).slice(0, 500); }
  } finally {
    cancels.delete(task.taskId);
    emit(task, true); persist(); pump();
  }
}

// Save the cover (native platforms — yt-dlp writes its own) and optionally re-encode to H.264.
async function postProcess(task, file, settings, onProgress) {
  if (!file || task.choice?.images) return file;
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
      const signedIn = (await loginStatus())[platform.id];
      if (!platform.login || signedIn || !/Sign in to confirm|not a bot|login required|requires authentication|需要登录|请先登录/i.test(error.message)) throw error;
      onChallenge(`${platform.name} 要求登录后才能解析：请在弹出的窗口中登录，登录完成后关闭窗口即可自动继续`);
      await openLogin(platform);
      if (!(await loginStatus())[platform.id]) throw new Error(`没有检测到 ${platform.name} 登录，已取消解析。`);
      info = await ytdlp.parse(url, platform);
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
  handle('app:info', async () => ({ version, platforms: PLATFORMS.map(({ id, name, engine }) => ({ id, name, engine })) }));

  handle('parse', async (text) => { parsing++; try { return publicParse(await parseLink(text)); } finally { parsing--; } });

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
  handle('task:clear', async () => {
    for (const [id, t] of tasks) if (['done', 'error', 'canceled'].includes(t.status)) tasks.delete(id);
    persist();
  });
  handle('file:open', async (file) => {
    if (!file || !existsSync(file)) throw new Error('文件不存在，可能已被移动或删除。');
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
  });
  handle('file:reveal', async (file) => {
    if (file && existsSync(file)) shell.showItemInFolder(file);
    else { await mkdir(getSettings().downloadDir, { recursive: true }); shell.openPath(getSettings().downloadDir); }
  });
  handle('clipboard:read', async () => clipboard.readText().slice(0, 4000));

  handle('settings:get', async () => getSettings());
  handle('settings:set', async (patch) => { const s = await saveSettings(patch || {}); pump(); return s; });
  handle('settings:chooseDir', async () => {
    const result = await dialog.showOpenDialog(main, { title: '选择下载保存位置', defaultPath: getSettings().downloadDir, properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return getSettings();
    return saveSettings({ downloadDir: result.filePaths[0] });
  });

  handle('login:status', async () => loginStatus());
  handle('login:open', async (id) => {
    const platform = PLATFORMS.find((p) => p.id === id);
    if (!platform) throw new Error('未知平台。');
    await openLogin(platform);
    return loginStatus();
  });
  handle('login:clear', async (id) => { await clearLogin(id); return loginStatus(); });

  handle('engine:info', async () => {
    const exe = await tools.ensureYtdlp().catch(() => '');
    return { ytdlp: exe ? await tools.version(exe) : '未安装', ffmpeg: existsSync(tools.ffmpeg()), runtime: tools.jsRuntime().arg.split(':')[0] };
  });
  handle('engine:update', async () => engineUpdate.run({ isBusy, manual: true }));
  handle('engine:status', async () => engineUpdate.status());
  handle('update:check', async () => appUpdate.check());
  handle('update:install', async () => appUpdate.install((p) => send('update:progress', p)));
  handle('open:external', async (url) => { if (/^https:\/\//.test(url)) await shell.openExternal(url); });
}

const send = (channel, payload) => { if (main && !main.isDestroyed()) main.webContents.send(channel, payload); };
let parsing = 0;
const isBusy = () => parsing > 0 || [...tasks.values()].some((t) => t.status === 'running' && t.engine === 'ytdlp');

// Startup maintenance: refresh the engine silently, then look for a new app version.
async function startupUpdates() {
  appUpdate.cleanupStale().catch(() => {});
  engineUpdate.onStatus((s) => send('engine:status', s));
  await engineUpdate.run({ isBusy });
  if (!getSettings().autoCheckUpdate) return;
  const update = await appUpdate.check().catch(() => null);
  if (update) send('update:available', update);
}

// A normal browser window on the shared site session: what the user signs in to here is
// what the parsers and yt-dlp use for higher quality or restricted videos.
const openLogins = new Map();
// One sign-in window per platform: parallel batch parses wait on the same window.
function openLogin(platform) {
  if (openLogins.has(platform.id)) return openLogins.get(platform.id);
  const pending = showLogin(platform).finally(() => openLogins.delete(platform.id));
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
app.on('window-all-closed', () => { if (quitting || !getSettings().closeToTray) app.quit(); });

app.whenReady().then(async () => {
  await loadActivation().catch(() => {}); // a read error must never block startup; it just means not activated
  if ((!TEST || process.env.XJ_FORCE_ACTIVATION) && !activationState().active) await requireActivation();
  if (quitting) return;
  await loadSettings();
  await loadTasks();
  registerIpc();
  await engineUpdate.applyStaged();
  createMain();
  createTray();
  // Continue anything that was still downloading when the app last closed.
  if (getSettings().autoResume) {
    for (const t of tasks.values()) if (t.status === 'paused' && canResume(t)) { t.status = 'queued'; t.phase = 'queued'; t.restored = t.engine === 'native' ? t.restored : false; }
    pump();
  }
  main.webContents.once('did-finish-load', () => setTimeout(() => startupUpdates().catch(() => {}), 4000));
});
