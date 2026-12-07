// 音乐引擎自动更新：每次启动检查 music-engine 发布里的签名清单，比当前引擎新就下载、校验并替换。
// 引擎单独发布（engine-v* 标签），修复平台接口不需要发新安装包。
const { rename, rm, writeFile, mkdir } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { REPO, ENGINE_TAG, engineManifestName, engineFilename, verifiedEngineManifest } = require('./update-manifest.cjs');
const { readText, viaAllLines, downloadVerified } = require('./update-net.cjs');
const { musicEngineInfo, userMusicEngine, newer, userToolsDir } = require('./tools.cjs');

const BASE = `https://github.com/${REPO}/releases/download/${ENGINE_TAG}/`;
let running = null;
let status = { state: 'idle', message: '', version: '' };
let listener = () => {};
function set(next) { status = { ...status, ...next, kind: 'music' }; listener(status); }

// 各线路读到的清单都要验签；取版本最高的一份（镜像可能缓存旧清单）
async function latestManifest() {
  const results = await Promise.allSettled(viaAllLines(BASE + engineManifestName,
    (url) => readText(url, { limit: 16 * 1024 }).then((t) => verifiedEngineManifest(JSON.parse(t)))));
  const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value.value);
  if (!ok.length) {
    // 还没发布过引擎时 GitHub 直连返回 404，不算错误
    const notFound = results.some((r) => r.status === 'rejected' && /HTTP 404/.test(r.reason?.message));
    if (notFound) return null;
    throw new Error('无法连接 GitHub 或加速线路。');
  }
  return ok.reduce((best, m) => (newer(m.version, best.version) ? m : best));
}

// 把下载好的新引擎换上；文件被占用（引擎正在运行）时留到下次启动
async function swapIn(staged, version) {
  const target = userMusicEngine();
  try {
    await rm(target, { force: true });
    await rename(staged, target);
    await writeFile(target + '.version', version + '\n');
    await rm(staged + '.version', { force: true }).catch(() => {});
    return true;
  } catch { return false; }
}

async function run({ isBusy = () => false, manual = false } = {}) {
  if (running) return running;
  running = (async () => {
    const current = musicEngineInfo().version;
    set({ state: 'checking', message: '正在检查音乐引擎更新…', version: current });
    try {
      const manifest = await latestManifest();
      if (!manifest || !newer(manifest.version, current)) {
        set({ state: 'latest', message: `音乐引擎已是最新版本 ${current}` });
        return status;
      }
      if (isBusy()) {
        set({ state: 'deferred', message: `发现音乐引擎 ${manifest.version}，等当前音乐任务结束后的下次启动再更新。` });
        return status;
      }
      await mkdir(userToolsDir(), { recursive: true });
      const staged = userMusicEngine() + '.new';
      const { line } = await downloadVerified(BASE + engineFilename(manifest.version), manifest, staged, (p) => {
        if (p.stage === 'probe') set({ state: 'downloading', message: '正在测速选择最快线路…' });
        if (p.stage === 'download' && p.total) set({ state: 'downloading', message: `正在通过${p.line}下载音乐引擎 ${Math.floor((p.received / p.total) * 100)}%` });
      });
      await writeFile(staged + '.version', manifest.version + '\n');
      if (isBusy() || !await swapIn(staged, manifest.version)) {
        set({ state: 'deferred', message: `音乐引擎 ${manifest.version} 已下载，下次启动时启用。` });
        return status;
      }
      set({ state: 'updated', message: `音乐引擎已自动更新到 ${manifest.version}（${line}）`, version: manifest.version });
    } catch (error) {
      set({ state: 'error', message: (manual ? '' : '音乐引擎自动更新未完成：') + error.message });
    }
    return status;
  })().finally(() => { running = null; });
  return running;
}

// 上次下载好但没能替换的引擎，在启动时、任何音乐请求之前换上
async function applyStaged() {
  const staged = userMusicEngine() + '.new';
  if (!existsSync(staged)) return;
  const { readFile } = require('node:fs/promises');
  const version = (await readFile(staged + '.version', 'utf8').catch(() => '')).trim();
  if (!version) { await rm(staged, { force: true }).catch(() => {}); return; }
  await swapIn(staged, version);
}

module.exports = { run, applyStaged, status: () => status, onStatus: (fn) => { listener = fn; } };
