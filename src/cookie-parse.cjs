// 识别各种来源的 Cookie 内容，不看文件后缀，只看内容。统一输出：
// { host, wide（对子域名也有效）, name, value, path, secure, httpOnly, expires（秒，0 表示仅本次会话，undefined 表示来源没有写） }
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { gunzipSync } = require('node:zlib');

const yes = (v) => v === true || v === 1 || /^(true|yes|1|✓|✔)$/i.test(String(v ?? '').trim());

// 各家的时间写法：秒、毫秒、Chrome 的 1601 年微秒、日期文字
function toSeconds(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (Number.isFinite(n)) {
    if (n <= 0) return 0;
    if (n > 1e16) return n / 1e6 - 11644473600;
    if (n > 1e14) return n / 1e6;
    return n > 1e11 ? n / 1000 : n;
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? 0 : date / 1000;
}

function make({ domain, hostOnly, name, value, path: cookiePath, secure, httpOnly, expires }, fallbackHost) {
  let raw = String(domain || fallbackHost || '').trim().toLowerCase();
  if (/^https?:\/\//.test(raw)) raw = raw.replace(/^https?:\/\//, '').replace(/[/:].*$/, '');
  const host = raw.replace(/^\./, '');
  if (!host || !name || value === undefined || value === null || typeof value === 'object') return null;
  // 没写明时：带点或主域名本身的视为对子域名也有效
  const wide = hostOnly === undefined ? raw.startsWith('.') || host.split('.').length === 2 : !hostOnly;
  return { host, wide, name: String(name).trim(), value: String(value), path: /^\//.test(cookiePath || '') ? cookiePath : '/',
    secure: secure === undefined || yes(secure) || /^__(Secure|Host)-/.test(name), httpOnly: yes(httpOnly), expires: toSeconds(expires) };
}

// ---------- JSON：扩展导出、Playwright / Puppeteer / Selenium、HAR、名称到值的对照表等 ----------
const ALIASES = {
  name: ['name', 'key', 'nameraw', 'cookiename'], value: ['value', 'contentraw', 'content', 'val', 'cookievalue'],
  domain: ['domain', 'hostkey', 'hostraw', 'host', 'url'], path: ['path', 'pathraw'], secure: ['secure', 'issecure', 'sendforraw'],
  httpOnly: ['httponly', 'ishttponly', 'httponlyraw'], hostOnly: ['hostonly'], session: ['session', 'issession'],
  expires: ['expirationdate', 'expires', 'expiry', 'expiresraw', 'expiresutc', 'expiration', 'expiresdate'],
};
function fromFields(record, fallbackHost) {
  const plain = {};
  for (const [key, value] of Object.entries(record)) plain[key.toLowerCase().replace(/[^a-z]/g, '')] = value;
  const c = {};
  for (const [field, names] of Object.entries(ALIASES)) {
    const key = names.find((n) => plain[n] !== undefined && plain[n] !== null && plain[n] !== '');
    if (key) c[field] = plain[key];
  }
  if (c.name === undefined || c.value === undefined) return null;
  if (c.hostOnly !== undefined) c.hostOnly = yes(c.hostOnly);
  if (yes(c.session)) c.expires = 0;
  return make(c, fallbackHost);
}

const looksLikeHost = (text) => /^(https?:\/\/)?\.?([\w-]+\.)+[a-z]{2,}\/?$/i.test(text);
// 请求记录里没写域名时，按整个网站处理
const urlHost = (url) => { try { return new URL(url).hostname.replace(/^.*?((youtube|google)\.com)$/, '.$1'); } catch { return ''; } };
// 这些字段里也有 name / value，但不是 Cookie
const NOT_COOKIES = /^(querystring|postdata|timings|origins|localstorage|sessionstorage|indexeddb)$/i;

function fromJson(node, host, out = [], depth = 0) {
  if (!node || depth > 12) return out;
  if (typeof node === 'string') { if (/^\s*[[{]/.test(node)) { try { fromJson(JSON.parse(node), host, out, depth + 1); } catch {} } return out; }
  if (Array.isArray(node)) { for (const item of node) fromJson(item, host, out, depth + 1); return out; }
  if (typeof node !== 'object') return out;
  // HAR 和各种请求记录：Cookie 可能只写在请求头里
  const own = urlHost(node.url) || host;
  if (/^cookie$/i.test(node.name) && typeof node.value === 'string' && node.value.includes('=')) { out.push(...fromHeader(node.value, own)); return out; }
  const cookie = fromFields(node, host);
  if (cookie) { out.push(cookie); return out; }
  const flat = [];
  for (const [key, value] of Object.entries(node)) {
    if (NOT_COOKIES.test(key)) continue;
    if (/headers$/i.test(key) && Array.isArray(value)) { fromJson(value.filter((h) => /^cookie$/i.test(h?.name)), own, out, depth + 1); continue; }
    if (/^cookies?$/i.test(key) && typeof value === 'string' && !/^\s*[[{]/.test(value)) out.push(...fromHeader(value, own));
    else if (typeof value === 'object') fromJson(value, looksLikeHost(key) ? key : own, out, depth + 1);
    else if (typeof value === 'string') { if (/^\s*[[{]/.test(value)) fromJson(value, own, out, depth + 1); else flat.push([key, value]); }
  }
  // { "SAPISID": "…" } 这类对照表；只有像登录 Cookie 的名称才采信，避免把普通配置当成 Cookie
  if (flat.some(([key]) => /^(SAPISID|LOGIN_INFO|__Secure-\w+)$/.test(key))) out.push(...flat.map(([name, value]) => make({ name, value }, own)).filter(Boolean));
  return out;
}

function parseJson(text, host) {
  const tries = [text];
  const start = text.search(/[[{]/), end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
  if (start < 0 || end <= start) return [];
  tries.push(text.slice(start, end + 1)); // 去掉前后的说明文字、代码块标记
  tries.push(tries[1].replace(/,\s*([\]}])/g, '$1')); // 多余的逗号
  // Python 打印出来的写法
  tries.push(tries[2].replace(/'((?:[^'\\]|\\.)*)'/g, (_, s) => JSON.stringify(s.replace(/\\'/g, "'"))).replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/\bNone\b/g, 'null'));
  for (const item of tries) { try { return fromJson(JSON.parse(item), host); } catch {} }
  // 每行一个 JSON
  return text.split(/\r?\n/).flatMap((line) => { try { return /^\s*[[{]/.test(line) ? fromJson(JSON.parse(line.trim().replace(/,$/, '')), host) : []; } catch { return []; } });
}

// ---------- 文本 ----------
// Netscape cookies.txt；复制时制表符变成空格的也能认
function parseNetscape(text) {
  return text.split(/\r?\n/).flatMap((raw) => {
    const httpOnly = raw.startsWith('#HttpOnly_');
    const line = (httpOnly ? raw.slice(10) : raw).trimStart();
    const m = line.match(/^(\S+)\s+(TRUE|FALSE)\s+(\/\S*)\s+(TRUE|FALSE)\s+(-?\d+(?:\.\d+)?)\s+([^\s=]+)(?:\s(.*))?$/i);
    if (!m || (m[1].startsWith('#'))) return [];
    return make({ domain: m[1], hostOnly: !yes(m[2]), path: m[3], secure: yes(m[4]), httpOnly, expires: m[5], name: m[6], value: (m[7] || '').trim() }) || [];
  });
}

// 表格：带表头的 CSV，或从开发者工具「应用 → Cookie」里直接复制的行
function parseTable(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const separator = lines[0].includes('\t') ? '\t' : [',', ';', '|'].find((s) => lines[0].split(s).length >= 3);
  if (!separator) return [];
  const split = (line) => {
    if (separator === '\t') return line.split('\t');
    const cells = []; let cell = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') { if (quoted && line[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
      else if (line[i] === separator && !quoted) { cells.push(cell); cell = ''; } else cell += line[i];
    }
    return [...cells, cell];
  };
  const head = split(lines[0]).map((h) => h.trim());
  if (head.some((h) => /^(name|key|名称)$/i.test(h)) && head.some((h) => /^(value|值)$/i.test(h))) {
    const names = head.map((h) => ({ 名称: 'name', 值: 'value' }[h] || h));
    return lines.slice(1).map((line) => { const cells = split(line); return fromFields(Object.fromEntries(names.map((n, i) => [n, cells[i]?.trim()]))); }).filter(Boolean);
  }
  return lines.map(split).filter((c) => c.length >= 5 && looksLikeHost(c[2].trim()) && c[3].trim().startsWith('/'))
    .map(([name, value, domain, cookiePath, expires, , httpOnly, secure]) => make({ name, value, domain, path: cookiePath, expires: /session|会话|會話/i.test(expires) ? 0 : expires, httpOnly: yes(httpOnly), secure: yes(secure) })).filter(Boolean);
}

// 请求头里的写法：a=b; c=d
function fromHeader(text, host) {
  return String(text).replace(/^\s*cookie\s*:\s*/i, '').split(/;|\r?\n/).map((part) => part.trim().match(/^([\w!#$%&'*+.^`|~-]+)\s*=\s*(.*)$/s))
    .filter(Boolean).map(([, name, value]) => make({ name, value: value.trim() }, host)).filter(Boolean);
}

// Set-Cookie、libwww-perl 的 Set-Cookie3
function parseSetCookie(text, host) {
  return [...text.matchAll(/^\s*set-cookie3?\s*:\s*(.+)$/gim)].flatMap(([, line]) => {
    const parts = line.match(/(?:[^;"]|"(?:[^"\\]|\\.)*")+/g) || [];
    const pairs = parts.map((p) => { const at = p.indexOf('='); return (at < 0 ? [p, 'true'] : [p.slice(0, at), p.slice(at + 1)]).map((s) => s.trim().replace(/^"(.*)"$/s, '$1')); });
    if (!pairs.length) return [];
    const attr = Object.fromEntries(pairs.slice(1).map(([k, v]) => [k.toLowerCase(), v]));
    return make({ name: pairs[0][0], value: pairs[0][1], domain: attr.domain, path: attr.path, secure: 'secure' in attr, httpOnly: 'httponly' in attr, expires: attr.expires }, host) || [];
  });
}

// 从开发者工具「复制为 cURL / fetch / PowerShell」，或整段请求头里找出 Cookie
function parseRequest(text, host) {
  const objects = [...text.matchAll(/System\.Net\.Cookie\(\s*"([^"]+)",\s*"([^"]*)",\s*"([^"]*)",\s*"([^"]+)"/g)];
  if (objects.length) return objects.map(([, name, value, cookiePath, domain]) => make({ name, value, path: cookiePath, domain })).filter(Boolean);
  const clean = /\^"/.test(text) ? text.replace(/\^(.)/gs, '$1') : text; // cmd 版 cURL 的转义
  const from = /\bcurl\b|fetch\(/.test(clean) ? urlHost(clean.match(/https?:\/\/[^\s'"\\]+/)?.[0]) || host : host;
  const found = clean.match(/(?:^|[\s'"$])cookie['"]?\s*[:=]\s*(?:'([^']+)'|"((?:[^"\\]|\\.)+)"|([^'"\r\n]+))/im) || clean.match(/\s(?:-b|--cookie)\s+\$?(?:'([^']+)'|"((?:[^"\\]|\\.)+)")/);
  return found ? fromHeader((found[1] || found[2] || found[3]).replace(/\\"/g, '"'), from) : [];
}

function parseText(text, host, depth = 0) {
  const source = text.replace(/^\uFEFF/, '').trim();
  if (!source) return [];
  for (const parser of [parseNetscape, (t) => parseJson(t, host), parseTable, (t) => parseSetCookie(t, host), (t) => parseRequest(t, host)]) {
    const found = parser(source);
    if (found.length) return found;
  }
  if (depth < 2) {
    // 整体做过 Base64 或网址编码的，解开后再认一次
    const compact = source.replace(/\s+/g, '');
    if (compact.length > 40 && /^[\w+/-]+=*$/.test(compact)) {
      const found = parseText(Buffer.from(compact, 'base64').toString('utf8'), host, depth + 1);
      if (found.length) return found;
    }
    if (/^%(5B|7B)/i.test(source)) { try { return parseText(decodeURIComponent(source), host, depth + 1); } catch {} }
  }
  // 普通的 a=b; c=d 最宽松，放在最后；至少要有一个像登录 Cookie 的名称
  const pairs = fromHeader(source.replace(/^["'`]+|["'`]+$/g, ''), host);
  return pairs.some((c) => /SID$|LOGIN_INFO|^__(Secure|Host)-/.test(c.name)) ? pairs : [];
}

// ---------- 浏览器的 Cookie 数据库 ----------
async function parseSqlite(buffer) {
  const dir = await mkdtemp(path.join(tmpdir(), 'xj-cookies-'));
  let db;
  try {
    const file = path.join(dir, 'c.sqlite');
    await writeFile(file, buffer);
    db = new DatabaseSync(file);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
    if (tables.includes('moz_cookies')) {
      return db.prepare('SELECT host, name, value, path, CAST(expiry AS TEXT) AS expiry, isSecure, isHttpOnly FROM moz_cookies').all()
        .map((r) => make({ domain: r.host, hostOnly: !r.host.startsWith('.'), name: r.name, value: r.value, path: r.path, expires: r.expiry, secure: !!r.isSecure, httpOnly: r.isHttpOnly })).filter(Boolean);
    }
    if (tables.includes('cookies')) {
      const rows = db.prepare("SELECT host_key, name, value, path, CAST(expires_utc AS TEXT) AS expiry, is_secure, is_httponly FROM cookies WHERE value <> ''").all();
      if (!rows.length) throw new Error('这是 Chrome / Edge 的 Cookie 数据库，内容被浏览器加密，其他程序读不了。请直接用「换个浏览器登录」，或用浏览器扩展导出。');
      return rows.map((r) => make({ domain: r.host_key, hostOnly: !r.host_key.startsWith('.'), name: r.name, value: r.value, path: r.path, expires: r.expiry, secure: !!r.is_secure, httpOnly: r.is_httponly })).filter(Boolean);
    }
    return [];
  } finally {
    db?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

function decode(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString('utf16le');
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  return buffer.toString('utf8');
}

// source：文件内容（Buffer）或粘贴的文字；host：内容里没写域名时按哪个网站处理
async function parseCookies(source, host) {
  if (typeof source === 'string') return parseText(source, host);
  let buffer = source;
  if (buffer[0] === 0x1f && buffer[1] === 0x8b) buffer = gunzipSync(buffer, { maxOutputLength: 64 * 1024 * 1024 });
  if (buffer.subarray(0, 15).toString('latin1') === 'SQLite format 3') return parseSqlite(buffer);
  return parseText(decode(buffer), host);
}

module.exports = { parseCookies, make };
