// YouTube 登录信息的筛选与备用导入。首选方式是 browser-login.cjs 打开真正的浏览器登录；
// 这里负责筛选 Cookie，并提供从 Firefox 或 cookies.txt 导入的备用方式。
// Chrome / Edge 在 Windows 上对 Cookie 做了应用绑定加密，其他程序读不了，只能用 cookies.txt。
const { spawn } = require('node:child_process');
const { mkdtemp, readFile, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');

const inDomain = (host, domains) => domains.some((d) => host === d || host.endsWith('.' + d));

// 解析 Netscape cookies.txt，只保留指定域名下未过期的 Cookie，其他网站的内容直接丢弃
function parseCookiesTxt(text, domains, now = Date.now() / 1000) {
  const cookies = [];
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const httpOnly = raw.startsWith('#HttpOnly_');
    const line = httpOnly ? raw.slice(10) : raw;
    if (!line.trim() || line.startsWith('#')) continue;
    const fields = line.split('\t');
    if (fields.length < 7) continue;
    const [domain, subdomains, cookiePath, secure, expiry, name] = fields;
    const host = domain.replace(/^\./, '').toLowerCase();
    if (!name || !inDomain(host, domains)) continue;
    const expires = Number(expiry) || 0;
    if (expires && expires <= now) continue;
    const isSecure = secure.toUpperCase() === 'TRUE';
    cookies.push({
      url: `http${isSecure ? 's' : ''}://${host}${cookiePath || '/'}`, name, value: fields.slice(6).join('\t'), path: cookiePath || '/', secure: isSecure, httpOnly,
      // __Host- 开头的 Cookie 不允许带 domain
      ...(subdomains.toUpperCase() === 'TRUE' && !name.startsWith('__Host-') ? { domain: '.' + host } : {}),
      ...(expires ? { expirationDate: expires } : {}),
    });
  }
  return cookies;
}

const YOUTUBE_DOMAINS = ['youtube.com', 'google.com'];
// 浏览器调试接口返回的 Cookie 转成 Electron 的格式，同样只保留指定域名
const fromBrowser = (cookies, domains) => cookies.filter((c) => inDomain(c.domain.replace(/^\./, '').toLowerCase(), domains)).map((c) => ({
  url: `http${c.secure ? 's' : ''}://${c.domain.replace(/^\./, '')}${c.path}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
  ...(c.domain.startsWith('.') ? { domain: c.domain } : {}),
  ...(c.session ? {} : { expirationDate: c.expires }),
}));

// source 是 cookies.txt 的文本，或浏览器返回的 Cookie 数组
function youtubeCookies(source) {
  const cookies = Array.isArray(source) ? fromBrowser(source, YOUTUBE_DOMAINS) : parseCookiesTxt(source, YOUTUBE_DOMAINS);
  if (!cookies.some((c) => c.name === 'SAPISID' && new URL(c.url).hostname.endsWith('youtube.com'))) {
    throw new Error('没有找到 YouTube 的登录信息。请在浏览器里完成登录后再重试。');
  }
  return cookies;
}

async function readCookiesFile(file) {
  if ((await stat(file)).size > 10 * 1024 * 1024) throw new Error('文件过大，请选择浏览器导出的 cookies.txt。');
  return readFile(file, 'utf8');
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
    if (/could not find firefox/i.test(stderr)) throw new Error('这台电脑上没有找到 Firefox。请安装并登录 YouTube 后重试，或改用 cookies.txt 导入。');
    const text = await readFile(file, 'utf8').catch(() => '');
    if (!text) throw new Error('读取 Firefox 失败，请关闭 Firefox 后重试，或改用 cookies.txt 导入。');
    return text;
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

module.exports = { parseCookiesTxt, youtubeCookies, readCookiesFile, readFirefox };
