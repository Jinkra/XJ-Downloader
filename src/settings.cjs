const { app, session } = require('electron');
const { mkdir, readFile, rename, writeFile } = require('node:fs/promises');
const path = require('node:path');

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
});
let current = null;

async function loadSettings() {
  try { current = { ...defaults(), ...JSON.parse((await readFile(file(), 'utf8')).replace(/^\uFEFF/, '')) }; } catch { current = defaults(); }
  await applyProxy();
  return current;
}
const getSettings = () => ({ ...current });

async function saveSettings(patch) {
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
  for (const key of ['closeToTray', 'notifyOnDone', 'autoResume', 'saveCover', 'saveSubtitle', 'saveDanmaku', 'transcodeH264']) {
    if (typeof patch[key] === 'boolean') next[key] = patch[key];
  }
  current = next;
  await applyProxy();
  await mkdir(path.dirname(file()), { recursive: true });
  const temp = file() + '.tmp';
  await writeFile(temp, JSON.stringify(current, null, 2));
  await rename(temp, file());
  return getSettings();
}

// Update checks use Electron's network stack, so it follows the same proxy choice.
async function applyProxy() {
  const config = current.proxyMode === 'none' ? { mode: 'direct' } : current.proxyMode === 'custom' && current.proxyUrl ? { proxyRules: current.proxyUrl } : { mode: 'system' };
  await session.defaultSession.setProxy(config).catch(() => {});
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
