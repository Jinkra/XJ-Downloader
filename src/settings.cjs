const { app, session } = require('electron');
const { mkdir, readFile, rename, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { MUSIC_PLATFORMS, siteSession } = require('./platforms.cjs');

const file = () => path.join(app.getPath('userData'), 'settings.json');
const defaults = () => ({
  downloadDir: path.join(app.getPath('downloads'), '小金下载器'),
  proxyMode: 'system', // system | none | custom
  proxyUrl: '',
  concurrency: 3,
  subfolderByPlatform: false,
  autoCheckUpdate: true,
  codecMode: 'compatible', // compatible | efficient
  closeToTray: true,        // X minimises to the tray and keeps downloading
  notifyOnDone: true,       // Windows notification when a download finishes
  autoResume: true,         // continue unfinished downloads after a restart
  saveCover: false,         // also save the cover image
  saveSubtitle: false,      // yt-dlp platforms: save subtitles (zh/en)
  saveDanmaku: false,       // Bilibili: save danmaku (.xml)
  transcodeH264: false,     // re-encode AV1/VP9 to H.264 for universal playback
  musicDir: '',             // music downloads ('' = <downloadDir>\音乐)
  musicQuality: 'lossless', // lossless | high | standard (a ceiling: the best the platform allows)
  musicOutput: 'wav',
  musicSearchPlatform: 'all',
  saveLyrics: true,         // save .lrc next to each song
  embedTags: true,          // write title/artist/album and embed the cover
  musicdlEnabled: true,     // 安装并启用 musicdl 扩展音源（每次启动自动升级）
  clipboardWatch: false,    // offer to parse a supported link found on the clipboard when the window gains focus
});
let current = null;
let writes = Promise.resolve();

async function loadSettings() {
  try { current = { ...defaults(), ...JSON.parse((await readFile(file(), 'utf8')).replace(/^\uFEFF/, '')) }; } catch { current = defaults(); }
  try { await applyProxy(current); } catch {
    current.proxyMode = 'system';
    await applyProxy(current).catch(() => {});
  }
  return current;
}
const getSettings = () => ({ ...current });

function saveSettings(patch) {
  const write = writes.then(() => persistSettings(patch));
  writes = write.catch(() => {});
  return write;
}

async function persistSettings(patch) {
  const next = { ...current };
  if (typeof patch.downloadDir === 'string' && patch.downloadDir) next.downloadDir = patch.downloadDir;
  if (['system', 'none', 'custom'].includes(patch.proxyMode)) next.proxyMode = patch.proxyMode;
  if (typeof patch.proxyUrl === 'string') {
    const value = patch.proxyUrl.trim();
    if (value && !/^(https?|socks5h?|socks4a?):\/\/[^\s]+$/i.test(value)) throw new Error('代理地址格式应为 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080');
    next.proxyUrl = value;
  }
  if (Number.isInteger(patch.concurrency)) next.concurrency = Math.min(6, Math.max(1, patch.concurrency));
  if (typeof patch.subfolderByPlatform === 'boolean') next.subfolderByPlatform = patch.subfolderByPlatform;
  if (typeof patch.autoCheckUpdate === 'boolean') next.autoCheckUpdate = patch.autoCheckUpdate;
  if (['compatible', 'efficient'].includes(patch.codecMode)) next.codecMode = patch.codecMode;
  if (typeof patch.musicDir === 'string') next.musicDir = patch.musicDir;
  if (['lossless', 'high', 'standard'].includes(patch.musicQuality)) next.musicQuality = patch.musicQuality;
  if (['wav', 'mp3'].includes(patch.musicOutput)) next.musicOutput = patch.musicOutput;
  if (patch.musicSearchPlatform === 'all' || MUSIC_PLATFORMS.some((platform) => platform.id === patch.musicSearchPlatform)) {
    next.musicSearchPlatform = patch.musicSearchPlatform;
  }
  for (const key of ['saveLyrics', 'embedTags', 'closeToTray', 'notifyOnDone', 'autoResume', 'saveCover', 'saveSubtitle', 'saveDanmaku', 'transcodeH264', 'clipboardWatch', 'musicdlEnabled']) {
    if (typeof patch[key] === 'boolean') next[key] = patch[key];
  }
  const proxyChanged = next.proxyMode !== current.proxyMode || next.proxyUrl !== current.proxyUrl;
  try {
    if (proxyChanged) await applyProxy(next);
    await mkdir(path.dirname(file()), { recursive: true });
    const temp = file() + '.tmp';
    await writeFile(temp, JSON.stringify(next, null, 2));
    await rename(temp, file());
  } catch (error) {
    if (proxyChanged) await applyProxy(current).catch(() => {});
    throw error;
  }
  current = next;
  return getSettings();
}

// Search, embedded site windows, downloads and updates use these two Chromium sessions.
async function applyProxy(settings) {
  const config = settings.proxyMode === 'none' ? { mode: 'direct' }
    : settings.proxyMode === 'custom' && settings.proxyUrl ? { mode: 'fixed_servers', proxyRules: settings.proxyUrl.replace(/^socks5h:/i, 'socks5:') }
      : { mode: 'system' };
  const results = await Promise.allSettled([session.defaultSession.setProxy(config), siteSession().setProxy(config)]);
  if (results.some((result) => result.status === 'rejected')) throw new Error('无法应用代理设置，请检查代理地址。');
}

// Translate the proxy setting into a URL that yt-dlp understands ('' = direct).
async function proxyFor(url) {
  if (current.proxyMode === 'none') return '';
  if (current.proxyMode === 'custom') return current.proxyUrl;
  const rule = await session.defaultSession.resolveProxy(url).catch(() => 'DIRECT');
  const first = rule.split(';')[0].trim();
  const match = first.match(/^(PROXY|HTTPS|SOCKS5|SOCKS4|SOCKS)\s+(\S+)/i);
  if (!match) return '';
  const scheme = { PROXY: 'http', HTTPS: 'https', SOCKS5: 'socks5', SOCKS4: 'socks4', SOCKS: 'socks5' }[match[1].toUpperCase()];
  return `${scheme}://${match[2]}`;
}

module.exports = { loadSettings, getSettings, saveSettings, proxyFor };
