const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gzipSync } = require('node:zlib');
const { importCookies, youtubeCookies } = require('../src/cookie-import.cjs');
const { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { findBrowsers, proxyArgs, visited } = require('../src/browser-login.cjs');

const row = (...fields) => fields.join('\t');
const future = 4102444800;

const LOGIN = 'AFmm:QUQ3|a/b+c==';
const names = (cookies) => cookies.map((c) => c.name).sort();
// 每种来源都要认出同样的登录信息：值不能走样，能发给 www.youtube.com，重启软件后还在
async function assertLogin(label, source) {
  const cookies = await importCookies(source).catch((error) => { throw new Error(`${label}：${error.message}`); });
  const get = (name) => cookies.find((c) => c.name === name);
  assert.equal(get('SAPISID')?.value, 'sap/1-A_b', label);
  assert.equal(get('LOGIN_INFO')?.value, LOGIN, label);
  assert.equal(get('SAPISID').domain, '.youtube.com', label);
  assert.ok(get('SAPISID').expirationDate > Date.now() / 1000, label);
  assert.ok(get('SAPISID').expirationDate < Date.now() / 1000 + 200 * 365 * 86400, label);
  assert.deepEqual(names(cookies), ['LOGIN_INFO', 'SAPISID'], label);
}

test('只导入 YouTube 和 Google 的未过期 Cookie', async () => {
  const cookies = await importCookies(['\uFEFF# Netscape HTTP Cookie File', '',
    row('.youtube.com', 'TRUE', '/', 'TRUE', future, 'SAPISID', 'a'),
    row('#HttpOnly_.youtube.com', 'TRUE', '/', 'TRUE', future, 'LOGIN_INFO', 'b'),
    row('accounts.google.com', 'FALSE', '/', 'TRUE', 0, '__Host-GAPS', 'c'),
    row('.youtube.com', 'TRUE', '/', 'TRUE', 1, 'OLD', 'x'),
    row('.example.com', 'TRUE', '/', 'TRUE', future, 'secret', 'x'),
    row('.notyoutube.com', 'TRUE', '/', 'TRUE', future, 'SAPISID', 'x')].join('\r\n'));
  assert.deepEqual(cookies.map((c) => c.name), ['SAPISID', 'LOGIN_INFO', '__Host-GAPS']);
  assert.deepEqual(cookies[0], { url: 'https://youtube.com/', name: 'SAPISID', value: 'a', path: '/', secure: true, httpOnly: false, domain: '.youtube.com', expirationDate: future });
  assert.equal(cookies[1].httpOnly, true);
  assert.equal('domain' in cookies[2], false);
  assert.equal('expirationDate' in cookies[2], false);
});

test('自动识别 JSON 类格式', async () => {
  const pair = [['SAPISID', 'sap/1-A_b'], ['LOGIN_INFO', LOGIN]];
  const list = (fn) => pair.map(([name, value]) => fn(name, value));
  const ext = list((name, value) => ({ domain: '.youtube.com', expirationDate: future + 0.5, hostOnly: false, httpOnly: true, name, path: '/', sameSite: 'no_restriction', secure: true, session: false, storeId: '0', value, id: 1 }));
  const other = { ...ext[0], domain: '.example.com', name: 'secret' };
  const header = pair.map((p) => p.join('=')).join('; ');
  const cases = {
    'Cookie-Editor / EditThisCookie': JSON.stringify([...ext, other]),
    'J2TEAM Cookies': JSON.stringify({ url: 'https://www.youtube.com', cookies: ext }),
    Playwright: JSON.stringify({ cookies: list((name, value) => ({ name, value, domain: '.youtube.com', path: '/', expires: future, httpOnly: true, secure: true, sameSite: 'None' })),
      origins: [{ origin: 'https://www.youtube.com', localStorage: [{ name: 'yt-player', value: 'x' }] }] }),
    Selenium: JSON.stringify(list((name, value) => ({ domain: '.youtube.com', expiry: future, httpOnly: true, name, path: '/', secure: true, value }))),
    'Cookie Quick Manager': JSON.stringify(list((name, value) => ({ 'Host raw': 'https://.youtube.com/', 'Name raw': name, 'Path raw': '/', 'Content raw': value, Expires: '01-01-2100 00:00:00', 'Expires raw': String(future), 'Send for': 'Encrypted connections only', 'Send for raw': 'true', 'HTTP only raw': 'true' }))),
    '毫秒时间': JSON.stringify(list((name, value) => ({ host: 'youtube.com', name, value, expires: future * 1000 }))),
    'Chrome 微秒时间': JSON.stringify(list((name, value) => ({ host_key: '.youtube.com', name, value, expires_utc: (future + 11644473600) * 1e6 }))),
    '文字时间': JSON.stringify(list((name, value) => ({ Domain: '.youtube.com', Name: name, Value: value, Expires: '2099-12-31T00:00:00.000Z' }))),
    '名称对照表': JSON.stringify(Object.fromEntries(pair)),
    '按域名分组': JSON.stringify({ 'youtube.com': Object.fromEntries(pair), 'example.com': { SAPISID: 'x' } }),
    'JSON 里套请求头': JSON.stringify({ platform: 'youtube', cookie: header }),
    'JSON 里套 JSON 文字': JSON.stringify({ data: JSON.stringify(ext) }),
    '每行一个 JSON': ext.map((c) => JSON.stringify(c)).join('\n'),
    '带说明文字和多余逗号': '导出结果：\n```json\n' + JSON.stringify(ext, null, 2).replace(/\}\n\]$/, '},\n]') + '\n```',
    'Python 打印': `[${list((n, v) => `{'name': '${n}', 'value': '${v}', 'domain': '.youtube.com', 'secure': True, 'expiry': None}`).join(', ')}]`,
    HAR: JSON.stringify({ log: { entries: [{ request: { url: 'https://www.youtube.com/', headers: [{ name: 'User-Agent', value: 'x' }, { name: 'cookie', value: header }], queryString: [{ name: 'v', value: '1' }], cookies: [] }, response: { headers: [{ name: 'Date', value: 'x' }] } }] } }),
  };
  for (const [label, text] of Object.entries(cases)) await assertLogin(label, text);
});

test('自动识别文本类格式和各种编码', async () => {
  const header = `SAPISID=sap/1-A_b; LOGIN_INFO=${LOGIN}`;
  const txt = [row('.youtube.com', 'TRUE', '/', 'TRUE', future, 'SAPISID', 'sap/1-A_b'), row('.youtube.com', 'TRUE', '/', 'TRUE', future, 'LOGIN_INFO', LOGIN)].join('\n');
  const cases = {
    'cookies.txt': txt,
    '制表符变成空格': txt.replaceAll('\t', '    '),
    '请求头': 'Cookie: ' + header,
    '只有内容': header,
    '每行一个': header.replace('; ', '\n'),
    '整段请求头': `GET / HTTP/1.1\nHost: www.youtube.com\nCookie: ${header}\nAccept: */*`,
    'cURL (bash)': `curl 'https://www.youtube.com/' \\\n  -H 'accept: */*' \\\n  -H 'cookie: ${header}' \\\n  --compressed`,
    'cURL (bash) -b': `curl 'https://www.youtube.com/' \\\n  -H 'accept: */*' \\\n  -b '${header}'`,
    'cURL (cmd)': `curl ^"https://www.youtube.com/^" ^\n  -H ^"accept: */*^" ^\n  -b ^"${header.replace('|', '^|')}^"`,
    fetch: `fetch("https://www.youtube.com/", {\n "headers": {\n "accept": "*/*",\n "cookie": "${header}"\n },\n "method": "GET"\n});`,
    PowerShell: `$session.Cookies.Add((New-Object System.Net.Cookie("SAPISID", "sap/1-A_b", "/", ".youtube.com")))\n$session.Cookies.Add((New-Object System.Net.Cookie("LOGIN_INFO", "${LOGIN}", "/", ".youtube.com")))`,
    'Set-Cookie': `Set-Cookie: SAPISID=sap/1-A_b; Domain=.youtube.com; Path=/; Expires=Thu, 31 Dec 2099 00:00:00 GMT; Secure\nSet-Cookie: LOGIN_INFO=${LOGIN}; Domain=.youtube.com; Path=/; Secure; HttpOnly`,
    'libwww-perl': `#LWP-Cookies-2.0\nSet-Cookie3: SAPISID="sap/1-A_b"; path="/"; domain=".youtube.com"; path_spec; secure; expires="2099-12-31 00:00:00Z"; version=0\nSet-Cookie3: LOGIN_INFO="${LOGIN}"; path="/"; domain=".youtube.com"; path_spec; version=0`,
    CSV: `domain,name,value,path,expires\n.youtube.com,SAPISID,sap/1-A_b,/,${future}\n.youtube.com,LOGIN_INFO,"${LOGIN}",/,${future}`,
    '开发者工具表格': [row('SAPISID', 'sap/1-A_b', '.youtube.com', '/', '2099-12-31T00:00:00.000Z', '41', '', '✓', 'None'), row('LOGIN_INFO', LOGIN, '.youtube.com', '/', '2099-12-31T00:00:00.000Z', '300', '✓', '✓', 'None')].join('\n'),
    Base64: Buffer.from(header).toString('base64'),
    '网址编码': encodeURIComponent(JSON.stringify({ SAPISID: 'sap/1-A_b', LOGIN_INFO: LOGIN })),
    'UTF-16 文件': Buffer.from('\uFEFF' + txt, 'utf16le'),
    'gzip 文件': gzipSync(txt),
  };
  for (const [label, source] of Object.entries(cases)) await assertLogin(label, source);
});

test('识别浏览器的 Cookie 数据库，不留临时文件', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'xj-test-'));
  const leftovers = () => readdirSync(tmpdir()).filter((name) => name.startsWith('xj-cookies-')).length;
  const before = leftovers();
  try {
    const build = (file, sql, rows) => {
      const db = new DatabaseSync(path.join(dir, file));
      db.exec(sql);
      for (const r of rows) db.prepare(`INSERT INTO ${file} VALUES (${r.map(() => '?').join()})`).run(...r);
      db.close();
      return readFileSync(path.join(dir, file));
    };
    const firefox = 'CREATE TABLE moz_cookies (host, name, value, path, expiry INTEGER, isSecure, isHttpOnly)';
    await assertLogin('Firefox', build('moz_cookies', firefox, [['.youtube.com', 'SAPISID', 'sap/1-A_b', '/', future * 1000, 1, 0], ['.youtube.com', 'LOGIN_INFO', LOGIN, '/', future, 1, 1]]));
    const chrome = build('cookies', 'CREATE TABLE cookies (host_key, name, value, path, expires_utc INTEGER, is_secure, is_httponly, encrypted_value)', [['.youtube.com', 'SAPISID', '', '/', 1, 1, 0, 'v20']]);
    await assert.rejects(importCookies(chrome), /被浏览器加密/);
    assert.equal(leftovers(), before);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('导入内容不能用时说明原因', async () => {
  const line = (name, domain = '.youtube.com', time = future) => row(domain, 'TRUE', '/', 'TRUE', time, name, 'a');
  await assert.rejects(importCookies(line('SAPISID')), /缺少 LOGIN_INFO/);
  await assert.rejects(importCookies(line('SAPISID', '.google.com')), /没有 YouTube 的/);
  await assert.rejects(importCookies([line('SAPISID', undefined, 1), line('LOGIN_INFO', undefined, 1)].join('\n')), /已经过期/);
  await assert.rejects(importCookies(line('SAPISID', '.example.com')), /没有找到 YouTube 的登录信息/);
  for (const junk of ['', '<html><body class="a">你好</body></html>', '{"theme":"dark","port":7890}', 'a=1; b=2', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2])]) await assert.rejects(importCookies(junk), /没有识别出 Cookie/);
  // 只有备用名称时补上 SAPISID
  assert.deepEqual(names(await importCookies([line('__Secure-3PAPISID'), line('LOGIN_INFO')].join('\n'))), ['LOGIN_INFO', 'SAPISID', '__Secure-3PAPISID']);
});

test('浏览器读取的 Cookie 按同样规则筛选和转换', () => {
  const base = { path: '/', secure: true, httpOnly: true, session: false, expires: future };
  const cookies = youtubeCookies([{ ...base, domain: '.youtube.com', name: 'SAPISID', value: 'a' }, { ...base, domain: '.youtube.com', name: 'LOGIN_INFO', value: 'b' },
    { ...base, domain: 'accounts.google.com', name: '__Host-GAPS', value: 'c', session: true, expires: -1 },
    { ...base, domain: '.example.com', name: 'secret', value: 'x' }]);
  assert.deepEqual(cookies.map((c) => c.name), ['SAPISID', 'LOGIN_INFO', '__Host-GAPS']);
  assert.deepEqual(cookies[2], { url: 'https://accounts.google.com/', name: '__Host-GAPS', value: 'c', path: '/', secure: true, httpOnly: true });
  assert.throws(() => youtubeCookies([]), /没有找到 YouTube 的登录信息/);
});

test('优先系统默认浏览器，支持自定义安装目录，并沿用软件的代理设置', () => {
  const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\L' };
  const paths = { 'Tabbit Browser.exe': 'D:\\浏览器\\Tabbit Browser.exe' };
  assert.equal(findBrowsers({ progId: 'TbBrHTM.ABC', paths }, env, () => true)[0].exe, 'D:\\浏览器\\Tabbit Browser.exe');
  assert.equal(findBrowsers({ progId: 'ChromeHTML', paths }, env, () => true)[0].id, 'chrome');
  assert.equal(findBrowsers({ progId: 'FirefoxURL-1' }, env, () => true)[0].exe, 'C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe');
  assert.equal(findBrowsers({}, env, (p) => p.startsWith('C:\\L') && p.endsWith('chrome.exe'))[0].id, 'chrome');
  assert.deepEqual(findBrowsers({}, env, () => false), []);
  assert.deepEqual(findBrowsers({ progId: 'ChromeHTML', paths }, env, () => true).map((b) => b.id), ['chrome', 'edge', 'tabbit']);
  assert.deepEqual(proxyArgs({ proxyMode: 'system' }), []);
  assert.deepEqual(proxyArgs({ proxyMode: 'none' }), ['--no-proxy-server']);
  assert.deepEqual(proxyArgs({ proxyMode: 'custom', proxyUrl: 'socks5h://127.0.0.1:1080' }), ['--proxy-server=socks5://127.0.0.1:1080']);
});

test('只有登录开始后真正到过 YouTube 才算登录完成', () => {
  const profile = mkdtempSync(path.join(tmpdir(), '小金 登录 #'));
  try {
    const done = ['https://www.youtube.com/'];
    assert.equal(visited(profile, done, 0), false);
    mkdirSync(path.join(profile, 'Default'));
    const db = new DatabaseSync(path.join(profile, 'Default', 'History'));
    db.exec('CREATE TABLE urls (url TEXT, last_visit_time INTEGER)');
    const now = Date.now();
    const add = (url, time) => db.prepare('INSERT INTO urls VALUES (?, ?)').run(url, (time + 11644473600000) * 1000);
    add('https://accounts.google.com/v3/signin/identifier?continue=https://www.youtube.com/signin', now + 1000);
    add('https://www.youtube.com/', now - 60000);
    assert.equal(visited(profile, done, now), false);
    add('https://www.youtube.com/oops', now + 1000);
    db.close();
    assert.equal(visited(profile, done, now), true);
  } finally { rmSync(profile, { recursive: true, force: true }); }
});
