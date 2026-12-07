// Puts the engines into vendor/tools before packaging:
//   yt-dlp.exe — official GitHub release, verified against its SHA2-256SUMS
//   ffmpeg.exe — reused from 小金工具箱 when present (or XJ_FFMPEG=path)
//   xj-music-engine.exe — built from the pinned Go music engine module
// Set HTTPS_PROXY if GitHub is slow or blocked.
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'vendor', 'tools');
const licenses = path.join(out, 'LICENSES');
const YTDLP_VERSION = process.env.XJ_YTDLP_VERSION || '2026.11.23';
const base = `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}`;

async function get(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function ytdlp() {
  const target = path.join(out, 'yt-dlp.exe');
  const sums = (await get(`${base}/SHA2-256SUMS`)).toString('utf8');
  const expected = (sums.split('\n').find((l) => /\syt-dlp\.exe$/.test(l.trim())) || '').split(/\s+/)[0];
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('SHA2-256SUMS 中没有 yt-dlp.exe');
  if (existsSync(target) && sha256(readFileSync(target)) === expected) { console.log('yt-dlp.exe 已是', YTDLP_VERSION); return; }
  console.log('下载 yt-dlp', YTDLP_VERSION, '…');
  const exe = await get(`${base}/yt-dlp.exe`);
  if (sha256(exe) !== expected) throw new Error('yt-dlp.exe 校验失败');
  writeFileSync(target, exe);
  writeFileSync(path.join(licenses, 'yt-dlp.txt'), `yt-dlp ${YTDLP_VERSION}\nhttps://github.com/yt-dlp/yt-dlp\nThe Unlicense (public domain). Bundled dependencies are listed at https://github.com/yt-dlp/yt-dlp/blob/master/THIRD_PARTY_LICENSES.txt\n`);
  console.log('yt-dlp.exe 已校验', expected.slice(0, 12));
}

function ffmpeg() {
  const target = path.join(out, 'ffmpeg.exe');
  if (existsSync(target)) { console.log('ffmpeg.exe 已存在'); return; }
  const candidates = [process.env.XJ_FFMPEG, path.join(root, '..', 'Jinkra工具箱', 'vendor', 'ffmpeg', 'ffmpeg.exe')].filter(Boolean);
  const source = candidates.find((c) => existsSync(c));
  if (!source) throw new Error('找不到 ffmpeg.exe：请设置 XJ_FFMPEG 指向一个 ffmpeg.exe');
  copyFileSync(source, target);
  const dir = path.dirname(source);
  for (const name of ['LICENSE', 'README.txt']) if (existsSync(path.join(dir, name))) copyFileSync(path.join(dir, name), path.join(licenses, 'ffmpeg-' + name));
  console.log('ffmpeg.exe 来自', source);
}

function musicEngine() {
  const result = spawnSync(process.env.XJ_GO || 'go', [
    'build', '-mod=readonly', '-trimpath', '-ldflags=-s -w', '-o', path.join(out, 'xj-music-engine.exe'), '.',
  ], { cwd: path.join(root, 'engines', 'music'), env: { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' }, stdio: 'inherit' });
  if (result.error?.code === 'ENOENT') throw new Error('构建音乐引擎需要 Go，请安装 Go 或设置 XJ_GO。');
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('音乐引擎构建失败。');
  // 随安装包附带的引擎版本，客户端据此判断能否用自动更新下载的新引擎
  writeFileSync(path.join(out, 'xj-music-engine.version'), readFileSync(path.join(root, 'engines', 'music', 'VERSION'), 'utf8').trim() + '\n');
}

(async () => {
  mkdirSync(licenses, { recursive: true });
  ffmpeg();
  musicEngine();
  await ytdlp();
})().catch((error) => { console.error(error.message || error); process.exit(1); });
