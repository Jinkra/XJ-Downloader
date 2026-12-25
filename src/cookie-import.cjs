// YouTube 登录信息的筛选与备用导入。首选方式是 browser-login.cjs 打开真正的浏览器登录；
// 这里负责筛选 Cookie，并提供从 Firefox、文件或粘贴内容导入的备用方式。
// Chrome / Edge 在 Windows 上对 Cookie 做了应用绑定加密，其他程序读不了，只能用扩展导出。
const { spawn } = require('node:child_process');
const { mkdtemp, readFile, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { make, parseCookies } = require('./cookie-parse.cjs');

const YOUTUBE_DOMAINS = ['youtube.com', 'google.com'];
const YEAR = 365 * 24 * 3600;
const inDomain = (host, domains) => domains.some((d) => host === d || host.endsWith('.' + d));

// 转成 Electron 的格式：只保留 YouTube / Google 未过期的 Cookie，其他网站的内容直接丢弃，重复的以最后一个为准
function toElectron(cookies, now = Date.now() / 1000) {
  const kept = new Map();
  for (const c of cookies) {
    if (!inDomain(c.host, YOUTUBE_DOMAINS) || (c.expires && c.expires <= now)) continue;
    // 请求头之类的来源不带有效期：按一年保存，否则重启软件就丢了
    const expires = c.expires === undefined ? now + YEAR : c.expires;
    // __Host- 开头的 Cookie 不允许带 domain
    const wide = c.wide && !c.name.startsWith('__Host-');
    kept.set([wide, c.host, c.path, c.name].join('|'), {
      url: `http${c.secure ? 's' : ''}://${c.host}${c.path}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
      ...(wide ? { domain: '.' + c.host } : {}), ...(expires ? { expirationDate: expires } : {}),
    });
  }
  return [...kept.values()];
}

// 筛选并确认确实能用：yt-dlp 要求 youtube.com 同时有 SAPISID 和 LOGIN_INFO 才算登录
function check(cookies) {
  const result = toElectron(cookies);
  const find = (name, site = 'youtube.com') => result.find((c) => c.name === name && inDomain(new URL(c.url).hostname, [site]));
  // 有的浏览器只留下 __Secure-3PAPISID，它和 SAPISID 的值相同
  const backup = !find('SAPISID') && find('__Secure-3PAPISID');
  if (backup) result.push({ ...backup, name: 'SAPISID', httpOnly: false });
  if (find('SAPISID') && find('LOGIN_INFO')) return result;
  if (find('SAPISID')) throw new Error('登录信息不完整，缺少 LOGIN_INFO。如果是从控制台用 document.cookie 复制的，请改用浏览器扩展导出，或复制请求头里的 Cookie。');
  if (find('SAPISID', 'google.com')) throw new Error('只找到 Google 的登录信息，没有 YouTube 的。请打开 youtube.com 确认已登录，再从那个页面导出。');
  if (!result.length && cookies.some((c) => inDomain(c.host, YOUTUBE_DOMAINS))) throw new Error('里面的登录信息已经过期，请重新登录后再导出。');
  throw new Error('没有找到 YouTube 的登录信息。请先登录 YouTube 再重试。');
}

// 软件打开的浏览器返回的 Cookie 数组
const youtubeCookies = (list) => check(list.map((c) => make({ ...c, hostOnly: !c.domain.startsWith('.'), expires: c.session ? 0 : c.expires })).filter(Boolean));

// 用户导入的内容：文件（Buffer）或粘贴的文字，格式自动识别
async function importCookies(source) {
  const cookies = await parseCookies(source, '.youtube.com');
  if (!cookies.length) throw new Error('没有识别出 Cookie。请确认内容来自浏览器扩展导出、开发者工具复制的请求，或 Firefox 的 cookies.sqlite。');
  return check(cookies);
}

async function readCookiesFile(file) {
  if ((await stat(file)).size > 50 * 1024 * 1024) throw new Error('文件过大，请确认选的是 Cookie 文件。');
  return readFile(file);
}

// 借用 yt-dlp 读取 Firefox。它会导出所有网站的 Cookie，所以只写进临时目录，读完立即删除。
// 目标地址是本机的无效端口：不访问任何网站，只让 yt-dlp 完成导出，因此退出码必然非零。
async function readFirefox(exe, profile = '') {
  const dir = await mkdtemp(path.join(tmpdir(), 'xj-cookies-'));
  const file = path.join(dir, 'cookies.txt');
  try {
    const stderr = await new Promise((resolve, reject) => {
      const child = spawn(exe, ['--ignore-config', '--no-warnings', '--encoding', 'utf-8', '--proxy', '', '--socket-timeout', '2', '--retries', '0', '--extractor-retries', '0',
        '--cookies-from-browser', 'firefox' + (profile ? ':' + profile : ''), '--cookies', file, '--simulate', 'http://127.0.0.1:9/'],
      { windowsHide: true, timeout: 60000, stdio: ['ignore', 'ignore', 'pipe'] });
      let output = '';
      child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-20000); });
      child.on('error', reject);
      child.on('close', () => resolve(output));
    });
    if (/could not find firefox/i.test(stderr)) throw new Error('这台电脑上没有找到 Firefox。请安装并登录 YouTube 后重试，或改用文件导入。');
    const text = await readFile(file, 'utf8').catch(() => '');
    if (!text) throw new Error('读取 Firefox 失败，请关闭 Firefox 后重试，或改用文件导入。');
    return text;
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

module.exports = { youtubeCookies, importCookies, readCookiesFile, readFirefox };
