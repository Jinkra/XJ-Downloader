// Multi-route GitHub downloads (same routes as 小金工具箱): GitHub direct plus mainland mirrors.
// Every route is speed-tested; the fastest is used and the next one takes over on failure.
// Mirrors are only transport: callers always check the SHA-256 they got from a trusted source.
const { net } = require('electron');
const { createHash } = require('node:crypto');
const { open, rm } = require('node:fs/promises');

const LINES = [
  { name: 'GitHub 直连', prefix: '' },
  { name: 'GHFast 加速', prefix: 'https://ghfast.top/' },
  { name: 'GH-Proxy 加速', prefix: 'https://gh-proxy.org/' },
  { name: 'GH-Proxy CDN', prefix: 'https://cdn.gh-proxy.org/' },
  { name: 'Dpik 加速', prefix: 'https://gh.dpik.top/' },
];
const OFFICIAL = ['github.com', 'api.github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'];
const ALLOWED = new Set([...OFFICIAL, ...LINES.filter((l) => l.prefix).map((l) => new URL(l.prefix).hostname)]);
const PROBE_BYTES = 128 * 1024;
const SURVEY_TIMEOUT = 8000;
const STALL_TIMEOUT = 20000;

function checkHost(url, officialOnly) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !ALLOWED.has(u.hostname) || (officialOnly && !OFFICIAL.includes(u.hostname))) {
    throw new Error('更新地址无效。');
  }
}

// net.fetch follows the Windows proxy settings. Chromium hides redirect targets from fetch,
// so redirects are followed natively and the final address is checked against the allowlist.
async function request(url, { signal, headers = {}, officialOnly = false } = {}) {
  checkHost(url, officialOnly);
  const res = await net.fetch(url, { signal, redirect: 'follow', headers: { 'User-Agent': 'XJ-Downloader', ...headers } });
  try { checkHost(res.url || url, officialOnly && !/githubusercontent\.com$/.test(new URL(res.url || url).hostname)); }
  catch (error) { await res.body?.cancel?.().catch(() => {}); throw error; }
  return res;
}

async function readText(url, { limit = 512 * 1024, officialOnly = false, timeout = SURVEY_TIMEOUT } = {}) {
  const res = await request(url, { signal: AbortSignal.timeout(timeout), officialOnly });
  if (!res.ok || !res.body) { await res.body?.cancel?.().catch(() => {}); throw new Error(`HTTP ${res.status}`); }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > limit) throw new Error('响应过大。');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Fetch the same github.com URL through every route at once.
function viaAllLines(githubUrl, read) {
  return LINES.map((line) => read(line.prefix + githubUrl, line).then((value) => ({ line, value })));
}

async function probe(line, githubUrl, total) {
  const started = performance.now();
  const limit = Math.min(PROBE_BYTES, total || PROBE_BYTES);
  const res = await request(line.prefix + githubUrl, { signal: AbortSignal.timeout(SURVEY_TIMEOUT), headers: { Range: `bytes=0-${limit - 1}` } });
  if (![200, 206].includes(res.status) || !res.body) { await res.body?.cancel?.().catch(() => {}); throw new Error('线路不可用'); }
  let bytes = 0;
  let first;
  for await (const chunk of res.body) {
    if (!first) { first = chunk; if (chunk[0] !== 0x4d || chunk[1] !== 0x5a) throw new Error('线路未返回 EXE 文件'); }
    bytes += chunk.length;
    if (bytes >= limit) break;
  }
  if (bytes < limit) throw new Error('线路返回的文件不完整');
  return (limit * 1000) / Math.max(1, performance.now() - started);
}

async function receive(line, githubUrl, expected, file, report) {
  const controller = new AbortController();
  let stall = setTimeout(() => controller.abort(), STALL_TIMEOUT);
  const res = await request(line.prefix + githubUrl, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45 * 60 * 1000)]) });
  try {
    const length = Number(res.headers.get('content-length')) || 0;
    if (res.status !== 200 || !res.body || (expected.size && length && length !== expected.size)) throw new Error('线路返回的文件与发行包不符');
    const total = expected.size || length;
    const hash = createHash('sha256');
    const fh = await open(file, 'w');
    let size = 0, speed = 0, sampleBytes = 0, sampleAt = performance.now();
    try {
      for await (const chunk of res.body) {
        clearTimeout(stall); stall = setTimeout(() => controller.abort(), STALL_TIMEOUT);
        size += chunk.length;
        if (total && size > total) throw new Error('下载大小与发行包不符');
        hash.update(chunk);
        await fh.write(chunk);
        const now = performance.now();
        if (now - sampleAt >= 330) {
          const rate = ((size - sampleBytes) * 1000) / (now - sampleAt);
          speed = speed ? 0.65 * speed + 0.35 * rate : rate;
          sampleBytes = size; sampleAt = now;
          report?.({ stage: 'download', line: line.name, received: size, total, speed });
        }
      }
    } finally { await fh.close(); }
    if (hash.digest('hex') !== expected.sha256) throw new Error('SHA-256 校验未通过');
    return size;
  } finally { clearTimeout(stall); }
}

// Speed-test all routes, then download from the fastest, falling back route by route.
async function downloadVerified(githubUrl, expected, file, report) {
  report?.({ stage: 'probe', received: 0, total: expected.size || 0, speed: 0 });
  const tests = await Promise.all(LINES.map(async (line) => ({ line, speed: await probe(line, githubUrl, expected.size).catch(() => 0) })));
  tests.sort((a, b) => b.speed - a.speed);
  const usable = tests.filter((t) => t.speed > 0);
  const order = (usable.length ? usable : tests).map((t) => t.line);
  let lastError;
  for (const [index, line] of order.entries()) {
    if (index) report?.({ stage: 'switch', line: line.name, received: 0, total: expected.size || 0, speed: 0 });
    try {
      return { size: await receive(line, githubUrl, expected, file, report), line: line.name };
    } catch (error) {
      lastError = error;
      await rm(file, { force: true }).catch(() => {});
      if (['ENOSPC', 'EPERM', 'EACCES', 'EROFS'].includes(error.code)) throw new Error('无法写入更新文件，请检查磁盘空间和权限。');
    }
  }
  throw new Error('所有线路都没有完成下载：' + (lastError?.message || '网络不可用'));
}

function compareVersions(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

// Speed of every route for one file (bytes/s, 0 = unusable); used by the diagnostics probe.
const survey = (githubUrl, total) => Promise.all(LINES.map(async (line) => ({ line: line.name, speed: await probe(line, githubUrl, total).catch(() => 0) })));

module.exports = { LINES, readText, viaAllLines, downloadVerified, compareVersions, survey };
