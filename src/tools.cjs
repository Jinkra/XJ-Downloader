// Locates the bundled engines (yt-dlp, deno, ffmpeg) and keeps an updatable yt-dlp copy in userData.
const { app } = require('electron');
const { execFile } = require('node:child_process');
const { copyFile, mkdir, stat } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const path = require('node:path');

const bundledDir = () => app.isPackaged
  ? path.join(process.resourcesPath, 'tools')
  : path.join(__dirname, '..', 'vendor', 'tools');
const userToolsDir = () => path.join(app.getPath('userData'), 'tools');

const bundled = (name) => path.join(bundledDir(), name);

// yt-dlp updates itself in place, so run a copy that lives in a writable folder.
async function ensureYtdlp() {
  const target = path.join(userToolsDir(), 'yt-dlp.exe');
  const source = bundled('yt-dlp.exe');
  if (!existsSync(source) && !existsSync(target)) throw new Error('缺少解析引擎 yt-dlp.exe，请重新安装小金下载器。');
  if (!existsSync(target)) {
    await mkdir(userToolsDir(), { recursive: true });
    await copyFile(source, target);
  } else if (existsSync(source)) {
    // A newer installer ships a newer engine: prefer whichever is newer.
    const [a, b] = await Promise.all([stat(source), stat(target)]);
    if (a.mtimeMs > b.mtimeMs + 1000 && await version(source) > await version(target)) await copyFile(source, target);
  }
  return target;
}

function version(file) {
  return new Promise((resolve) => {
    execFile(file, ['--version'], { windowsHide: true, timeout: 20000 }, (error, stdout) => resolve(error ? '' : String(stdout).trim()));
  });
}

function jsRuntime() {
  const deno = bundled('deno.exe');
  if (existsSync(deno)) return { arg: 'deno:' + deno, env: {} };
  // Electron can act as Node.js, which yt-dlp accepts as a JavaScript runtime for YouTube.
  return { arg: 'node:' + process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
}

const ffmpeg = () => bundled('ffmpeg.exe');
const musicEngine = () => bundled('xj-music-engine.exe');

module.exports = { ensureYtdlp, version, jsRuntime, ffmpeg, musicEngine, userToolsDir };
