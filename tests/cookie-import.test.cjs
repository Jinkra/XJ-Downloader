const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseCookiesTxt, youtubeCookies } = require('../src/cookie-import.cjs');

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
