const { session } = require('electron');
const { PLATFORMS, platformOf, siteSession } = require('./platforms.cjs');
const { https } = require('./sites/common.cjs');
const { DESKTOP_UA } = require('./sites/sniffer.cjs');
const { searchEntries } = require('./ytdlp.cjs');

const youtube = PLATFORMS.find((platform) => platform.id === 'youtube');
const bilibili = PLATFORMS.find((platform) => platform.id === 'bilibili');
const indexedPaths = {
  douyin: /^\/video\/\d+\/?$/,
  kuaishou: /^\/(?:short-video|fw\/photo)\/[\w-]+\/?$/,
  xiaohongshu: /^\/(?:explore|discovery\/item)\/[\da-f]+\/?$/i,
  bilibili: /^\/video\/(?:BV[\da-z]+|av\d+)\/?$/i,
  x: /^\/(?:[\w]+\/status|i\/web\/status)\/\d+(?:\/video\/\d+)?\/?$/,
  tiktok: /^\/@[\w.-]+\/video\/\d+\/?$/,
};

async function fetchSearch(network, url, headers = {}) {
  const response = await network.fetch(url, {
    headers: { 'User-Agent': DESKTOP_UA, ...headers },
    signal: AbortSignal.timeout(7500),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

async function searchBilibili(keyword) {
  const entries = await searchEntries(keyword, bilibili, 8);
  const details = await Promise.allSettled(entries.map(async ({ id }) => {
    if (!/^\d+$/.test(id || '')) throw new Error('无效的 B 站作品编号');
    const response = await fetchSearch(siteSession(), `https://api.bilibili.com/x/web-interface/view?aid=${id}`, { Referer: 'https://www.bilibili.com/' });
    const { data, code } = await response.json();
    if (code !== 0 || !data?.bvid) throw new Error('B 站视频详情暂不可用');
    return { url: `https://www.bilibili.com/video/${data.bvid}`, title: data.title,
      author: data.owner?.name, thumbnail: data.pic, duration: data.duration };
  }));
  const items = details.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  if (entries.length && !items.length) throw new Error('B 站视频详情暂不可用');
  return items;
}

async function searchYouTube(keyword) {
  const entries = await searchEntries(keyword, youtube);
  return entries.map((entry) => ({
    url: `https://www.youtube.com/watch?v=${entry.id}`, title: entry.title,
    author: entry.channel || entry.uploader, duration: entry.duration,
    thumbnail: entry.thumbnail || entry.thumbnails?.find((image) => image.width >= 240)?.url,
  }));
}

function xmlText(text, tag) {
  const value = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(text)?.[1]?.trim() || '';
  if (value.startsWith('<![CDATA[') && value.endsWith(']]>')) return value.slice(9, -3);
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return value.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-f]+|#\d+);/gi, (entity, key) => {
    if (key[0] !== '#') return named[key.toLowerCase()];
    const code = /^#x/i.test(key) ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

async function searchIndex(keyword, domains) {
  const query = new URLSearchParams({ format: 'rss', q: `${keyword} 视频 (${domains.map((domain) => `site:${domain}`).join(' OR ')})` });
  const response = await fetchSearch(session.defaultSession, `https://www.bing.com/search?${query}`, {
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7',
  });
  const feed = await response.text();
  if (!/<rss\b/i.test(feed)) throw new Error('网页索引暂不可用');
  return [...feed.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([, item]) => ({ url: xmlText(item, 'link'), title: xmlText(item, 'title') }));
}

function videoResult(entry) {
  let url = URL.parse(https(entry.url));
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !entry.title?.trim()) return null;
  const platform = platformOf(url.href);
  if (platform.id === 'youtube') {
    const id = url.pathname === '/watch' ? url.searchParams.get('v')
      : url.hostname === 'youtu.be' ? url.pathname.slice(1) : url.pathname.match(/^\/(?:shorts|live)\/([\w-]+)\/?$/)?.[1];
    if (!/^[\w-]{11}$/.test(id || '')) return null;
    url = new URL(`https://www.youtube.com/watch?v=${id}`);
  } else {
    if (!indexedPaths[platform.id]?.test(url.pathname)) return null;
    if (platform.id !== 'xiaohongshu') {
      const part = platform.id === 'bilibili' && url.searchParams.get('p');
      url.search = /^\d+$/.test(part || '') && Number(part) > 1 ? `p=${part}` : '';
    }
  }
  url.hash = '';
  return { url: url.href, title: entry.title.trim(), author: entry.author || '', duration: Number(entry.duration) || 0,
    thumbnail: https(entry.thumbnail), platform: platform.id, platformName: platform.name };
}

async function searchVideos(text) {
  const keyword = String(text || '').trim().slice(0, 160);
  if (!keyword) throw new Error('请输入视频关键词。');
  const sources = [
    ['B 站', () => searchBilibili(keyword)],
    ['YouTube', () => searchYouTube(keyword)],
    ['网页索引', () => searchIndex(keyword, ['douyin.com', 'kuaishou.com', 'xiaohongshu.com'])],
    ['网页索引', () => searchIndex(keyword, ['tiktok.com', 'x.com', 'bilibili.com', 'youtube.com'])],
  ];
  const results = await Promise.allSettled(sources.map(([, search]) => search()));
  const platforms = new Map();
  const seen = new Set();
  const unavailable = new Set();
  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') { unavailable.add(sources[index][0]); continue; }
    for (const entry of result.value) {
      const video = videoResult(entry);
      if (!video || seen.has(video.url)) continue;
      seen.add(video.url);
      if (!platforms.has(video.platform)) platforms.set(video.platform, []);
      platforms.get(video.platform).push(video);
    }
  }
  const items = [];
  const groups = [...platforms.values()];
  for (let i = 0; groups.some((group) => i < group.length); i++) {
    for (const group of groups) if (group[i]) items.push(group[i]);
  }
  return { items, unavailable: [...unavailable] };
}

module.exports = { searchVideos };
