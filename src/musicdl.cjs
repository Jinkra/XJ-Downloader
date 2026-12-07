// musicdl 扩展音源：在用户数据目录准备一份独立的嵌入版 Python，安装 musicdl，
// 每次启动从 PyPI（作者在 GitHub 发版后同步发布）检查并升级。现有的平台接口和 Go 音乐引擎保持不变，
// musicdl 只作为额外的一个音源参与搜索、换源和下载。
const { app, net } = require('electron');
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync } = require('node:fs');
const { mkdir, readFile, rm, writeFile, readdir } = require('node:fs/promises');
const path = require('node:path');

const PY_VERSION = '3.12.10';
const PY_ZIP = `python-${PY_VERSION}-embed-amd64.zip`;
const PY_SHA256 = '4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3';
const PY_URLS = [`https://registry.npmmirror.com/-/binary/python/${PY_VERSION}/${PY_ZIP}`, `https://www.python.org/ftp/python/${PY_VERSION}/${PY_ZIP}`];
const GET_PIP = ['https://bootstrap.pypa.io/get-pip.py', 'https://mirrors.aliyun.com/pypi/get-pip.py'];
const INDEXES = ['https://pypi.tuna.tsinghua.edu.cn/simple', 'https://mirrors.aliyun.com/pypi/simple', 'https://pypi.org/simple'];
// 国内平台；海外源需要代理且多为 DRM 流，GD 音乐台实测返回 401，都不放进来
const SOURCES = ['NeteaseMusicClient', 'QQMusicClient', 'KugouMusicClient', 'KuwoMusicClient', 'MiguMusicClient', 'QianqianMusicClient',
  'BodianMusicClient', 'SodaMusicClient', 'FiveSingMusicClient'];
const SOURCE_NAMES = { NeteaseMusicClient: '网易云', QQMusicClient: 'QQ 音乐', KugouMusicClient: '酷狗', KuwoMusicClient: '酷我', MiguMusicClient: '咪咕',
  QianqianMusicClient: '千千', BodianMusicClient: '波点', SodaMusicClient: '汽水', FiveSingMusicClient: '5SING' };

const root = () => path.join(app.getPath('userData'), 'musicdl');
const pyDir = () => path.join(root(), 'python');
const python = () => path.join(pyDir(), 'python.exe');
const bridge = () => path.join(root(), 'bridge.py');

let status = { state: 'idle', message: '', version: '', kind: 'musicdl' };
let listener = () => {};
function set(next) { status = { ...status, ...next, kind: 'musicdl' }; listener(status); }

async function fetchBytes(urls, limit) {
  let last;
  for (const url of urls) {
    try {
      const res = await net.fetch(url, { signal: AbortSignal.timeout(180000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > limit) throw new Error('文件过大');
      return buf;
    } catch (error) { last = error; }
  }
  throw new Error('下载失败：' + (last?.message || '网络不可用'));
}

function run(file, args, { input, timeout = 600000, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { cwd, timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: 'buffer',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1' } }, (error, stdout, stderr) => {
      if (error) {
        const tail = String(stderr || '').trim().split(/\r?\n/).slice(-3).join(' ');
        return reject(new Error(error.killed ? '执行超时。' : (tail || error.message)));
      }
      resolve(stdout.toString('utf8'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}

// 依次尝试国内镜像和官方 PyPI
async function pip(args) {
  let last;
  for (const index of INDEXES) {
    try { return await run(python(), ['-m', 'pip', ...args, '-i', index, '--no-warn-script-location']); } catch (error) { last = error; }
  }
  throw last;
}

async function installPython() {
  set({ state: 'downloading', message: '正在下载 Python 运行环境（约 11 MB）…' });
  const zip = await fetchBytes(PY_URLS, 64 * 1024 * 1024);
  if (createHash('sha256').update(zip).digest('hex') !== PY_SHA256) throw new Error('Python 运行环境校验失败。');
  await rm(pyDir(), { recursive: true, force: true });
  await mkdir(pyDir(), { recursive: true });
  const zipFile = path.join(root(), PY_ZIP);
  await writeFile(zipFile, zip);
  await run('tar', ['-xf', zipFile, '-C', pyDir()]);
  await rm(zipFile, { force: true });
  // 嵌入版默认不加载 site-packages，打开它才能用 pip 安装的包
  const pth = (await readdir(pyDir())).find((n) => /^python\d+\._pth$/.test(n));
  if (pth) await writeFile(path.join(pyDir(), pth), `python${PY_VERSION.split('.').slice(0, 2).join('')}.zip\n.\nLib\\site-packages\nimport site\n`);
  set({ message: '正在安装 pip…' });
  const getPip = path.join(root(), 'get-pip.py');
  await writeFile(getPip, await fetchBytes(GET_PIP, 8 * 1024 * 1024));
  let last;
  for (const index of INDEXES) {
    try { await run(python(), [getPip, '-i', index, '--no-warn-script-location']); last = null; break; } catch (error) { last = error; }
  }
  await rm(getPip, { force: true });
  if (last) throw last;
}

async function version() {
  const out = await run(python(), [bridge()], { input: JSON.stringify({ action: 'version' }), timeout: 60000 });
  return JSON.parse(out).version || '';
}

let running = null;
// 启动时调用：缺什么装什么，然后升级 musicdl 到最新版
function prepare({ manual = false } = {}) {
  if (running) return running;
  running = (async () => {
    try {
      await mkdir(root(), { recursive: true });
      // 桥接脚本在 asar 包内，Python 读不到，复制一份出来
      await writeFile(bridge(), await readFile(path.join(__dirname, 'musicdl-bridge.py')));
      if (!existsSync(python())) await installPython();
      const before = await version().catch(() => '');
      set({ state: 'checking', message: before ? `正在检查 musicdl 更新（当前 ${before}）…` : '正在安装 musicdl 及其依赖，首次约需几分钟…', version: before });
      // 部分依赖（如 construct）只有源码包，需要 setuptools 才能构建，嵌入版 Python 默认没有
      await pip(['install', '--upgrade', 'setuptools', 'wheel']);
      await pip(['install', '--upgrade', '--prefer-binary', 'musicdl']);
      const after = await version();
      set({ state: before === after ? 'latest' : 'updated', version: after,
        message: !before ? `musicdl ${after} 已安装` : before === after ? `musicdl 已是最新版本 ${after}` : `musicdl 已更新到 ${after}` });
    } catch (error) {
      set({ state: 'error', message: (manual ? '' : 'musicdl 准备未完成：') + error.message });
    }
    return status;
  })().finally(() => { running = null; });
  return running;
}

const ready = () => !!status.version && existsSync(python()) && existsSync(bridge());

async function search(keyword, { size = 3 } = {}) {
  if (!ready()) throw new Error(running ? 'musicdl 正在准备中。' : 'musicdl 尚未安装。');
  const work = path.join(root(), 'work');
  const out = await run(python(), [bridge()], { timeout: 60000, input: JSON.stringify({ action: 'search', keyword, sources: SOURCES, size, timeout: 25, work_dir: work }) });
  rm(work, { recursive: true, force: true }).catch(() => {}); // musicdl 会写缓存文件，用完即删
  return JSON.parse(out).items || [];
}

// 转成音乐模块通用的歌曲格式；直链和请求头随歌曲保存，下载时直接使用
const toSong = (s) => ({
  platform: 'musicdl', id: `${s.source}:${s.id}`, title: s.title, artist: s.artist, album: s.album, duration: s.duration, cover: s.cover,
  free: !!s.url, unavailable: !s.url, sourceName: `musicdl · ${SOURCE_NAMES[s.source] || s.source.replace(/MusicClient$/, '')}`,
  link: '', direct: s.url ? { url: s.url, ext: s.ext || 'mp3', headers: { ...s.headers, ...(s.cookie ? { Cookie: s.cookie } : {}) } } : null,
  lyric: s.lyric || '',
});

const provider = {
  name: 'musicdl 扩展音源',
  async search(keyword) {
    return { items: (await search(keyword)).map(toSong), hasMore: false };
  },
  async resolve(song) {
    if (song.direct?.url) return { url: song.direct.url, ext: song.direct.ext, bitrate: 0, headers: song.direct.headers };
    throw new Error('musicdl 没有找到这首歌的可下载地址。');
  },
  async lyrics(song) { return song.lyric || ''; },
  async parseLink() { return null; },
};

module.exports = { prepare, provider, ready, status: () => status, onStatus: (fn) => { listener = fn; } };
