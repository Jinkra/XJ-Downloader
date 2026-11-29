// Platform table: how to recognise a link, which engine parses it, and where users sign in.
const { app, session } = require('electron');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');

const PLATFORMS = [
  { id: 'douyin', name: '抖音', engine: 'native', hosts: ['douyin.com', 'iesdouyin.com'], cookieDomains: ['douyin.com'], login: 'https://www.douyin.com/' },
  { id: 'kuaishou', name: '快手', engine: 'native', hosts: ['kuaishou.com', 'gifshow.com', 'chenzhongtech.com', 'kwai.com'], cookieDomains: ['kuaishou.com'], login: 'https://www.kuaishou.com/' },
  { id: 'xiaohongshu', name: '小红书', engine: 'native', hosts: ['xiaohongshu.com', 'xhslink.com'], cookieDomains: ['xiaohongshu.com'], login: 'https://www.xiaohongshu.com/explore' },
  { id: 'bilibili', name: 'B 站', engine: 'ytdlp', hosts: ['bilibili.com', 'b23.tv', 'bili2233.cn'], cookieDomains: ['bilibili.com'], login: 'https://passport.bilibili.com/login' },
  { id: 'youtube', name: 'YouTube', engine: 'ytdlp', hosts: ['youtube.com', 'youtu.be'], cookieDomains: ['youtube.com', 'google.com'], login: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F' },
  { id: 'x', name: 'X', engine: 'ytdlp', hosts: ['x.com', 'twitter.com'], cookieDomains: ['x.com', 'twitter.com'], login: 'https://x.com/i/flow/login' },
  { id: 'tiktok', name: 'TikTok', engine: 'ytdlp', hosts: ['tiktok.com'], cookieDomains: ['tiktok.com'], login: 'https://www.tiktok.com/login' },
];
const OTHER = { id: 'other', name: '其他网站', engine: 'ytdlp', hosts: [], cookieDomains: [] };

const SITE_PARTITION = 'persist:sites';
const siteSession = () => session.fromPartition(SITE_PARTITION);

// Pull the first link out of share text such as "7.94 复制打开抖音… https://v.douyin.com/xxxx/ …".
function extractUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s"'<>，。！？、；：【】（）《》]+/i);
  if (match) return match[0].replace(/[),.;!?]+$/, '');
  const bare = String(text || '').match(/\b((?:[\w-]+\.)+(?:com|cn|tv|be)\/[^\s"'<>，。]+)/i);
  return bare ? 'https://' + bare[1] : '';
}

function platformOf(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  return PLATFORMS.find((p) => p.hosts.some((h) => host === h || host.endsWith('.' + h))) || OTHER;
}

// Export the in-app sign-in cookies for a platform as a Netscape cookies.txt for yt-dlp.
async function cookieFile(platform) {
  if (!platform.cookieDomains.length) return '';
  const all = await siteSession().cookies.get({});
  const wanted = all.filter((c) => platform.cookieDomains.some((d) => c.domain.replace(/^\./, '') === d || c.domain.endsWith('.' + d)));
  if (!wanted.length) return '';
  const lines = ['# Netscape HTTP Cookie File'];
  for (const c of wanted) {
    const domain = c.hostOnly ? c.domain.replace(/^\./, '') : (c.domain.startsWith('.') ? c.domain : '.' + c.domain);
    const expiry = c.session || !c.expirationDate ? 0 : Math.floor(c.expirationDate);
    lines.push([domain, c.hostOnly ? 'FALSE' : 'TRUE', c.path || '/', c.secure ? 'TRUE' : 'FALSE', expiry, c.name, c.value].join('\t'));
  }
  const dir = path.join(app.getPath('userData'), 'cookies');
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, platform.id + '.txt');
  await writeFile(file, lines.join('\n') + '\n');
  return file;
}

async function loginStatus() {
  const all = await siteSession().cookies.get({});
  const marks = { bilibili: 'SESSDATA', youtube: 'SAPISID', x: 'auth_token', tiktok: 'sessionid', douyin: 'sessionid', kuaishou: 'userId', xiaohongshu: 'web_session' };
  const result = {};
  for (const p of PLATFORMS) {
    result[p.id] = all.some((c) => c.name === marks[p.id] && p.cookieDomains.some((d) => c.domain.replace(/^\./, '').endsWith(d)));
  }
  return result;
}

async function clearLogin(id) {
  const platform = PLATFORMS.find((p) => p.id === id);
  if (!platform) throw new Error('未知平台。');
  const ses = siteSession();
  const all = await ses.cookies.get({});
  for (const c of all) {
    if (!platform.cookieDomains.some((d) => c.domain.replace(/^\./, '').endsWith(d))) continue;
    const url = `http${c.secure ? 's' : ''}://${c.domain.replace(/^\./, '')}${c.path || '/'}`;
    await ses.cookies.remove(url, c.name).catch(() => {});
  }
}

module.exports = { PLATFORMS, SITE_PARTITION, siteSession, extractUrl, platformOf, cookieFile, loginStatus, clearLogin };
