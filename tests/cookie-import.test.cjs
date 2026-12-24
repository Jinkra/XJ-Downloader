const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseCookiesTxt, youtubeCookies } = require('../src/cookie-import.cjs');
const { findBrowser, proxyArgs } = require('../src/browser-login.cjs');

const row = (...fields) => fields.join('\t');
const future = 4102444800;

test('只导入 YouTube 和 Google 的未过期 Cookie', () => {
  const text = ['\uFEFF# Netscape HTTP Cookie File', '',
    row('.youtube.com', 'TRUE', '/', 'TRUE', future, 'SAPISID', 'a'),
    row('#HttpOnly_.youtube.com', 'TRUE', '/', 'TRUE', future, 'LOGIN_INFO', 'b'),
    row('accounts.google.com', 'FALSE', '/', 'TRUE', 0, '__Host-GAPS', 'c'),
    row('.youtube.com', 'TRUE', '/', 'TRUE', 1, 'OLD', 'x'),
    row('.example.com', 'TRUE', '/', 'TRUE', future, 'secret', 'x'),
    row('.notyoutube.com', 'TRUE', '/', 'TRUE', future, 'SAPISID', 'x')].join('\r\n');
  const cookies = youtubeCookies(text);
  assert.deepEqual(cookies.map((c) => c.name), ['SAPISID', 'LOGIN_INFO', '__Host-GAPS']);
  assert.deepEqual(cookies[0], { url: 'https://youtube.com/', name: 'SAPISID', value: 'a', path: '/', secure: true, httpOnly: false, domain: '.youtube.com', expirationDate: future });
  assert.equal(cookies[1].httpOnly, true);
  assert.equal('domain' in cookies[2], false);
  assert.equal('expirationDate' in cookies[2], false);
});

test('没有登录 YouTube 或文件格式不对时给出提示', () => {
  assert.throws(() => youtubeCookies(row('.youtube.com', 'TRUE', '/', 'TRUE', future, 'PREF', 'a')), /没有找到 YouTube 的登录信息/);
  assert.throws(() => youtubeCookies('<html>'), /没有找到 YouTube 的登录信息/);
  assert.deepEqual(parseCookiesTxt('', ['youtube.com']), []);
});

test('浏览器读取的 Cookie 按同样规则筛选和转换', () => {
  const base = { path: '/', secure: true, httpOnly: true, session: false, expires: future };
  const cookies = youtubeCookies([{ ...base, domain: '.youtube.com', name: 'SAPISID', value: 'a' },
    { ...base, domain: 'accounts.google.com', name: '__Host-GAPS', value: 'c', session: true, expires: -1 },
    { ...base, domain: '.example.com', name: 'secret', value: 'x' }]);
  assert.deepEqual(cookies, [
    { url: 'https://youtube.com/', name: 'SAPISID', value: 'a', path: '/', secure: true, httpOnly: true, domain: '.youtube.com', expirationDate: future },
    { url: 'https://accounts.google.com/', name: '__Host-GAPS', value: 'c', path: '/', secure: true, httpOnly: true }]);
  assert.throws(() => youtubeCookies([]), /没有找到 YouTube 的登录信息/);
});

test('优先系统默认浏览器，支持自定义安装目录，并沿用软件的代理设置', () => {
  const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\L' };
  const paths = { 'Tabbit Browser.exe': 'D:\\浏览器\\Tabbit Browser.exe' };
  assert.equal(findBrowser({ progId: 'TbBrHTM.ABC', paths }, env, () => true).exe, 'D:\\浏览器\\Tabbit Browser.exe');
  assert.equal(findBrowser({ progId: 'ChromeHTML', paths }, env, () => true).id, 'chrome');
  assert.equal(findBrowser({ progId: 'FirefoxURL-1' }, env, () => true).exe, 'C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe');
  assert.equal(findBrowser({}, env, (p) => p.startsWith('C:\\L') && p.endsWith('chrome.exe')).id, 'chrome');
  assert.equal(findBrowser({}, env, () => false), null);
  assert.deepEqual(proxyArgs({ proxyMode: 'system' }), []);
  assert.deepEqual(proxyArgs({ proxyMode: 'none' }), ['--no-proxy-server']);
  assert.deepEqual(proxyArgs({ proxyMode: 'custom', proxyUrl: 'socks5h://127.0.0.1:1080' }), ['--proxy-server=socks5://127.0.0.1:1080']);
});
