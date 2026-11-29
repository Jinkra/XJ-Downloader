// Keeps yt-dlp current without bothering the user: checked on every start, downloaded over the
// fastest route, verified, and swapped in only while nothing is parsing or downloading.
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { rename, rm } = require('node:fs/promises');
const { ensureYtdlp, version } = require('./tools.cjs');
const { readText, viaAllLines, downloadVerified } = require('./update-net.cjs');

const BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
let running = null;
let status = { state: 'idle', message: '', version: '' };
let listener = () => {};

function set(next) { status = { ...status, ...next }; listener(status); }

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file).on('data', (d) => hash.update(d)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

// The expected hash comes from GitHub itself, or from two mirrors that agree with each other.
async function expectedHash() {
  const parse = (text) => {
    const line = text.split('\n').find((l) => /\syt-dlp\.exe\s*$/.test(l));
    const hash = line && line.trim().split(/\s+/)[0];
    if (!/^[0-9a-f]{64}$/.test(hash || '')) throw new Error('SHA2-256SUMS 无效');
    return hash;
  };
  const results = await Promise.allSettled(viaAllLines(BASE + 'SHA2-256SUMS', (url) => readText(url, { limit: 16 * 1024 }).then(parse)));
  const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  const direct = ok.find((r) => r.line.prefix === '');
  if (direct) return direct.value;
  const counts = new Map();
  for (const r of ok) counts.set(r.value, (counts.get(r.value) || 0) + 1);
  const agreed = [...counts].find(([, n]) => n >= 2);
  if (agreed) return agreed[0];
  throw new Error(ok.length ? '各线路返回的校验值不一致，已跳过本次更新。' : '无法连接 GitHub 或加速线路。');
}

async function sizeHint() {
  const text = await readText('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest', { officialOnly: true, timeout: 6000 }).catch(() => '');
  try {
    const release = JSON.parse(text);
    const asset = release.assets.find((a) => a.name === 'yt-dlp.exe');
    return { version: release.tag_name, size: asset?.size || 0 };
  } catch { return { version: '', size: 0 }; }
}

async function run({ isBusy = () => false, manual = false } = {}) {
  if (running) return running;
  running = (async () => {
    const exe = await ensureYtdlp();
    const current = await version(exe);
    set({ state: 'checking', message: '正在检查解析引擎更新…', version: current });
    try {
      const [sha256, hint] = await Promise.all([expectedHash(), sizeHint()]);
      if (sha256 === await sha256File(exe)) {
        set({ state: 'latest', message: `已是最新版本 ${current}` });
        return status;
      }
      if (isBusy()) {
        set({ state: 'deferred', message: `发现新版本${hint.version ? ' ' + hint.version : ''}，等当前任务结束后的下次启动再更新。` });
        return status;
      }
      const staged = exe + '.new';
      const { line } = await downloadVerified(`${BASE}yt-dlp.exe`, { sha256, size: hint.size }, staged, (p) => {
        if (p.stage === 'probe') set({ state: 'downloading', message: '正在测速选择最快线路…' });
        if (p.stage === 'download' && p.total) set({ state: 'downloading', message: `正在通过${p.line}下载新引擎 ${Math.floor((p.received / p.total) * 100)}%` });
      });
      const next = await version(staged);
      if (!/^\d{4}\.\d{2}\.\d{2}/.test(next)) { await rm(staged, { force: true }); throw new Error('新引擎无法运行，已保留当前版本。'); }
      if (isBusy()) { set({ state: 'deferred', message: `新版本 ${next} 已下载，下次启动时启用。` }); return status; }
      await rm(exe + '.old', { force: true }).catch(() => {});
      await rename(exe, exe + '.old');
      await rename(staged, exe);
      await rm(exe + '.old', { force: true }).catch(() => {});
      set({ state: 'updated', message: `已自动更新到 ${next}（${line}）`, version: next });
    } catch (error) {
      set({ state: 'error', message: (manual ? '' : '自动更新未完成：') + error.message });
    }
    return status;
  })().finally(() => { running = null; });
  return running;
}

// A staged engine left by an earlier run is swapped in before anything uses yt-dlp.
async function applyStaged() {
  const exe = await ensureYtdlp().catch(() => '');
  if (!exe) return;
  const staged = exe + '.new';
  const next = await version(staged);
  if (!/^\d{4}\.\d{2}\.\d{2}/.test(next)) { await rm(staged, { force: true }).catch(() => {}); return; }
  await rename(staged, exe).catch(() => {});
}

module.exports = { run, applyStaged, status: () => status, onStatus: (fn) => { listener = fn; } };
