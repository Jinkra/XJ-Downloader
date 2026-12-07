// Music workspace: search and download from 网易云音乐 / QQ 音乐 / 酷狗 / 酷我.
// Only tracks the platform itself lets the current listener play are downloadable: free tracks, or
// tracks the signed-in account (in-app login, its cookies) is entitled to. Paid / VIP-only tracks
// are listed but marked unavailable — nothing here works around a platform's paywall.
const { siteSession } = require('./platforms.cjs');
const engine = require('./music-engine.cjs');
const musicdl = require('./musicdl.cjs');
const { net } = require('electron');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const QUALITY = { lossless: 3, high: 2, standard: 1 }; // user's preference ceiling

async function get(url, headers = {}, { text = false, method = 'GET', body, timeout = 12000, signal } = {}) {
  // Every platform call has a deadline: one hung request must not stall a search across five platforms.
  const deadline = AbortSignal.timeout(timeout);
  const res = await siteSession().fetch(url, { method, body, headers: { 'User-Agent': UA, ...headers }, redirect: 'follow', signal: signal ? AbortSignal.any([signal, deadline]) : deadline })
    .catch((error) => { signal?.throwIfAborted(); throw new Error(error.name === 'TimeoutError' || /abort/i.test(error.message) ? '平台接口响应超时，请稍后重试。' : error.message); });
  if (!res.ok) throw new Error(`平台接口请求失败（HTTP ${res.status}）。`);
  const raw = await res.text();
  if (text) return raw;
  try { return JSON.parse(raw); } catch { throw new Error('接口返回异常（HTTP ' + res.status + '）'); }
}
const fmtArtist = (list) => (list || []).map((a) => a.name || a).filter(Boolean).join(' / ');
const httpsUrl = (u) => (u ? String(u).replace(/^http:\/\//, 'https://') : '');
async function withFallback(primary, alternate, accepts = Boolean) {
  let result;
  let error;
  try { result = await primary(); } catch (cause) { error = cause; }
  if (accepts(result)) return result;
  try { return await alternate(); } catch (cause) { if (error || !result) throw error || cause; return result; }
}

// ---------------- 网易云音乐 ----------------
const NE = { Referer: 'https://music.163.com/' };
// fee: 0/8 free, 1 VIP, 4 paid album. When the response carries `privilege`, it also says whether the
// song can be played at all here (st < 0 / pl = 0: no copyright on NetEase, whatever fee says).
function neSong(s) {
  const pr = s.privilege;
  const unavailable = pr ? (pr.st < 0 || (!pr.pl && !pr.fee)) : s.st < 0;
  return {
    platform: 'netease', id: String(s.id), title: s.name, artist: fmtArtist(s.ar || s.artists), album: (s.al || s.album)?.name || '',
    duration: Math.round((s.dt || s.duration || 0) / 1000), cover: httpsUrl((s.al || s.album)?.picUrl),
    unavailable, free: !unavailable && ![1, 4].includes(s.fee), link: `https://music.163.com/#/song?id=${s.id}`,
  };
}
const netease = {
  name: '网易云音乐',
  async search(keyword, page = 1) {
    const query = `s=${encodeURIComponent(keyword)}&type=1&limit=30&offset=${(page - 1) * 30}`;
    // XMusicDownloader 的网易云搜索线路，保留现有网页接口作为备选。
    const d = await withFallback(() => get(`https://music.163.com/api/cloudsearch/pc?${query}`, NE),
      () => get(`https://music.163.com/api/search/get/web?${query}`, NE), (data) => data?.result?.songs?.length);
    const songs = d.result?.songs || [];
    // Search results lack cover art: fetch details in one call.
    const detail = songs.length ? await get(`https://music.163.com/api/song/detail?ids=[${songs.map((s) => s.id).join(',')}]`, NE).catch(() => null) : null;
    const byId = new Map((detail?.songs || []).map((s) => [s.id, s]));
    return { items: songs.map((s) => neSong({ ...s, ...(byId.get(s.id) || {}) })), hasMore: (d.result?.songCount || 0) > page * 30 };
  },
  async resolve(song, quality, signal) {
    const br = { 3: 999000, 2: 320000, 1: 128000 }[quality];
    const d = await get(`https://music.163.com/api/song/enhance/player/url?ids=[${song.id}]&br=${br}`, NE, { signal });
    const u = d.data?.[0];
    if (!u?.url) throw new Error(u?.code === -110 || u?.fee === 1 ? '这首歌需要会员，请在「账号登录」登录有会员的网易云账号后下载。' : '这首歌暂无版权或不可下载。');
    if (u.freeTrialInfo) throw new Error('当前账号只能试听这首歌的片段，无法下载完整歌曲。');
    return { url: u.url, ext: (u.type || 'mp3').toLowerCase(), bitrate: Math.round((u.br || 0) / 1000) };
  },
  async lyrics(song) {
    const d = await get(`https://music.163.com/api/song/lyric?id=${song.id}&lv=1&tv=-1`, NE).catch(() => null);
    return d?.lrc?.lyric || '';
  },
  async parseLink(url) {
    const id = (url.match(/[?&#/]id=(\d+)/) || url.match(/\/(?:song|playlist|album)\/(\d+)/) || [])[1];
    if (!id) return null;
    if (/playlist/.test(url)) {
      const d = await get(`https://music.163.com/api/v6/playlist/detail?id=${id}&n=1000`, NE);
      const ids = (d.playlist?.trackIds || []).map((t) => t.id);
      const songs = [];
      for (let i = 0; i < ids.length; i += 200) {
        const part = await get(`https://music.163.com/api/song/detail?ids=[${ids.slice(i, i + 200).join(',')}]`, NE);
        songs.push(...(part.songs || []));
      }
      return { title: d.playlist?.name || '歌单', items: songs.map(neSong) };
    }
    if (/album/.test(url)) {
      const d = await get(`https://music.163.com/api/v1/album/${id}`, NE);
      return { title: d.album?.name || '专辑', items: (d.songs || []).map((s) => neSong({ ...s, al: { ...(s.al || {}), picUrl: s.al?.picUrl || d.album?.picUrl } })) };
    }
    const d = await get(`https://music.163.com/api/song/detail?ids=[${id}]`, NE);
    return { title: '', items: (d.songs || []).map(neSong) };
  },
};

// ---------------- QQ 音乐 ----------------
const QQ = { Referer: 'https://y.qq.com/' };

function expandQQShare(link) {
  if (link.port || link.username || link.password) throw new Error('QQ 音乐分享链接无效。');
  link.protocol = 'https:';
  return new Promise((resolve, reject) => {
    const request = net.request({ url: link.href, session: siteSession(), redirect: 'manual', credentials: 'omit', headers: { 'User-Agent': UA } });
    let target = link;
    const finish = (error) => {
      clearTimeout(timer);
      if (error) reject(error); else resolve(target);
      request.abort();
    };
    const timer = setTimeout(() => finish(new Error('QQ 音乐分享链接响应超时。')), 10000);
    request.on('redirect', (_status, _method, location) => {
      const next = URL.parse(location);
      if (!next || next.protocol !== 'https:' || next.port || next.username || next.password || platformOfMusicUrl(next.href) !== 'qq') {
        finish(new Error('QQ 音乐分享链接的跳转地址无效。'));
        return;
      }
      target = next;
      if (qqSongId(target)) finish();
      else request.followRedirect();
    });
    request.once('response', (response) => {
      finish(target.href !== link.href && response.statusCode === 200 ? null : new Error('找不到这个 QQ 音乐分享链接对应的页面。'));
    });
    request.once('error', () => finish(new Error('无法打开 QQ 音乐分享链接。')));
    request.end();
  });
}

function qqSongId(link) {
  const id = link.pathname.match(/\/(?:songDetail|song)\/(\w+)(?:\.html)?\/?$/)?.[1]
    || link.searchParams.get('songmid') || link.searchParams.get('songid') || '';
  return /^\w+$/.test(id) ? id : '';
}

const qqSong = (s) => ({
  platform: 'qq', id: s.mid || s.songmid, mediaMid: s.file?.media_mid || s.mid || s.songmid, title: s.name || s.title || s.songname, artist: fmtArtist(s.singer), album: s.album?.name || s.albumname || '',
  duration: s.interval || 0, cover: s.album?.mid ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${s.album.mid}.jpg` : '',
  free: !Number(s.pay?.pay_play ?? s.pay?.payplay ?? s.payplay ?? 0), link: `https://y.qq.com/n/ryqq/songDetail/${s.mid || s.songmid}`,
  sizes: { flac: s.file?.size_flac, mp3_320: s.file?.size_320mp3, mp3_128: s.file?.size_128mp3 },
});
async function qqLoginUin() {
  const cookies = await siteSession().cookies.get({ domain: 'qq.com' }).catch(() => []);
  const uin = cookies.find((c) => c.name === 'uin' || c.name === 'p_uin')?.value || '0';
  return uin.replace(/^o0*/, '') || '0';
}
const qq = {
  name: 'QQ 音乐',
  async search(keyword, page = 1) {
    const query = `w=${encodeURIComponent(keyword)}&format=json&p=${page}&n=30`;
    // MusicHelper 使用的 QQ 搜索线路。
    const d = await withFallback(() => get(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?${query}&new_json=1&cr=1`, QQ),
      () => get(`https://c.y.qq.com/soso/fcgi-bin/search_for_qq_cp?${query}&platform=h5&g_tk=5381`, QQ), (data) => data?.data?.song?.list?.length);
    const list = d.data?.song?.list || [];
    return { items: list.map(qqSong), hasMore: (d.data?.song?.totalnum || 0) > page * 30 };
  },
  async resolve(song, quality, signal) {
    const candidates = [
      quality >= 3 && ['F000', 'flac', 1411], quality >= 2 && ['M800', 'mp3', 320], ['M500', 'mp3', 128], ['C400', 'm4a', 96],
    ].filter(Boolean);
    const uin = await qqLoginUin();
    for (const [prefix, ext, bitrate] of candidates) {
      signal?.throwIfAborted();
      const data = { req_0: { module: 'vkey.GetVkeyServer', method: 'CgiGetVkey', param: { guid: String(Math.floor(Math.random() * 1e10)), songmid: [song.id], songtype: [0], uin, loginflag: 1, platform: '20', filename: [`${prefix}${song.mediaMid || song.id}.${ext}`] } }, comm: { uin, format: 'json', ct: 24, cv: 0 } };
      const d = await get('https://u.y.qq.com/cgi-bin/musicu.fcg?data=' + encodeURIComponent(JSON.stringify(data)), QQ, { signal }).catch(() => null);
      const info = d?.req_0?.data?.midurlinfo?.[0];
      if (info?.purl) return { url: (d.req_0.data.sip?.[0] || 'https://ws.stream.qqmusic.qq.com/') + info.purl, ext, bitrate };
    }
    throw new Error(song.free ? '暂时取不到这首歌的地址，请稍后重试。' : '这首歌需要会员，请在「账号登录」登录有会员的 QQ 音乐账号后下载。');
  },
  async lyrics(song) {
    const d = await get(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${song.id}&format=json&nobase64=1&g_tk=5381`, QQ).catch(() => null);
    return (d?.lyric || '').replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
  },
  async parseLink(url) {
    const song = qqSongId(new URL(url));
    const list = url.match(/(?:playlist|playsquare)\/(\d+)/) || url.match(/[?&]id=(\d+)/);
    if (song) {
      const type = /^\d+$/.test(song) ? 'songid' : 'songmid';
      const d = await get(`https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?${type}=${song}&format=json`, QQ);
      return { title: '', items: (d.data || []).map((s) => qqSong({ ...s, name: s.name || s.title })) };
    }
    if (list) {
      const d = await get(`https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&new_format=1&format=json&disstid=${list[1]}`, QQ);
      const cd = d.cdlist?.[0];
      return { title: cd?.dissname || '歌单', items: (cd?.songlist || []).map(qqSong) };
    }
    return null;
  },
};

// ---------------- 酷狗 ----------------
const kgSong = (s) => ({
  platform: 'kugou', id: s.hash, albumId: s.album_id || '', title: s.songname || s.filename, artist: s.singername || '', album: s.album_name || '',
  duration: s.duration || 0, cover: '', free: !(Number(s.privilege) >= 10 || s.pay_type === 3), link: `https://www.kugou.com/song/#hash=${s.hash}`,
  hashes: { sq: s.sqhash, hq: s['320hash'], std: s.hash },
});
const kugou = {
  name: '酷狗音乐',
  async search(keyword, page = 1) {
    const d = await get(`http://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(keyword)}&page=${page}&pagesize=30&showtype=1`);
    return { items: (d.data?.info || []).map(kgSong), hasMore: (d.data?.total || 0) > page * 30 };
  },
  async resolve(song, quality, signal) {
    const order = [quality >= 3 && song.hashes?.sq, quality >= 2 && song.hashes?.hq, song.id].filter(Boolean);
    let last;
    for (const hash of order) {
      signal?.throwIfAborted();
      const d = await get(`https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${hash}`, {}, { signal }).catch(() => null);
      if (d?.url) {
        if (d.imgUrl && !song.cover) song.cover = d.imgUrl.replace('{size}', '480');
        return { url: d.url, ext: (d.extName || 'mp3').toLowerCase(), bitrate: d.bitRate || 128 };
      }
      last = d?.error;
    }
    throw new Error(last && /付费/.test(last) ? '这首歌需要付费，酷狗只提供免费歌曲下载。' : '取不到这首歌的地址。');
  },
  async lyrics(song) {
    const s = await get(`https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=&duration=&hash=${song.id}`).catch(() => null);
    const c = s?.candidates?.[0];
    if (!c) return '';
    const d = await get(`https://lyrics.kugou.com/download?ver=1&client=pc&id=${c.id}&accesskey=${c.accesskey}&fmt=lrc&charset=utf8`).catch(() => null);
    return d?.content ? Buffer.from(d.content, 'base64').toString('utf8') : '';
  },
  async parseLink() { return null; },
};

// ---------------- 酷我 ----------------
const kwDecode = (s) => String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"');
const kwSong = (s) => ({
  platform: 'kuwo', id: String(s.MUSICRID || s.musicrid || s.rid || '').replace('MUSIC_', ''), title: kwDecode(s.SONGNAME || s.NAME || s.name),
  artist: kwDecode(s.ARTIST || s.artist), album: kwDecode(s.ALBUM || s.album), duration: Number(s.DURATION || s.duration || 0),
  cover: s.web_albumpic_short ? `https://img4.kuwo.cn/star/albumcover/500/${s.web_albumpic_short.replace(/^\d+\//, '')}` : (s.pic || ''),
  // PAY is 0 for free tracks. The legacy URL endpoint ignores entitlement, so paid tracks are never fetched.
  free: String(s.PAY ?? s.pay ?? '0') === '0' || s.isListenFee === false, link: `https://www.kuwo.cn/play_detail/${String(s.MUSICRID || s.rid || '').replace('MUSIC_', '')}`,
});
const kuwo = {
  name: '酷我音乐',
  async search(keyword, page = 1) {
    const raw = await get(`http://search.kuwo.cn/r.s?all=${encodeURIComponent(keyword)}&ft=music&itemset=web_2013&client=kt&cluster=0&pn=${page - 1}&rn=30&rformat=json&encoding=utf8`, {}, { text: true });
    const d = JSON.parse(raw.replace(/'/g, '"'));
    return { items: (d.abslist || []).map(kwSong), hasMore: Number(d.TOTAL || 0) > page * 30 };
  },
  async resolve(song, _quality, signal) {
    if (!song.free) throw new Error('这首歌是酷我的付费歌曲，酷我只提供免费歌曲下载。');
    const url = (await get(`http://antiserver.kuwo.cn/anti.s?type=convert_url&rid=MUSIC_${song.id}&format=mp3&response=url`, {}, { text: true, signal })).trim();
    if (!/^https?:/.test(url)) throw new Error('取不到这首歌的地址。');
    return { url, ext: 'mp3', bitrate: 128 };
  },
  async lyrics(song) {
    const d = await get(`http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${song.id}`).catch(() => null);
    const toTime = (t) => { const s = Number(t); return `[${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}]`; };
    return (d?.data?.lrclist || []).map((l) => toTime(l.time) + l.lineLyric).join('\n');
  },
  async parseLink(url) {
    const id = (url.match(/play_detail\/(\d+)/) || [])[1];
    if (!id) return null;
    const d = await get(`http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${id}`);
    const info = d.data?.songinfo;
    return info ? { title: '', items: [kwSong({ rid: id, name: info.songName, artist: info.artist, album: info.album, duration: info.duration, pic: info.pic, PAY: info.isListenFee ? '1' : '0' })] } : null;
  },
};

// ---------------- 咪咕音乐 ----------------
const MIGU_WEB = { Referer: 'http://music.migu.cn/', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 9_1 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Version/9.0 Mobile/13B143 Safari/601.1' };
const MIGU_APP = { Referer: 'https://music.migu.cn/', 'User-Agent': 'Android_migu/7.41.13 okhttp/3.12.13', channel: '0146832', version: '7.41.13' };
const miguImg = (items) => { const u = (items || []).map((i) => i.img).filter(Boolean).pop() || ''; return u.startsWith('//') ? 'https:' + u : u.startsWith('/') ? 'https://d.musicapp.migu.cn' + u : u; };
const miguSong = (s) => ({
  platform: 'migu', id: s.contentId, copyrightId: s.copyrightId, songId: s.id, albumId: s.albums?.[0]?.id || '',
  title: s.name, artist: fmtArtist(s.singers), album: s.albums?.[0]?.name || '', duration: 0, cover: miguImg(s.imgItems),
  lyricUrl: s.lyricUrl || '', free: String(s.chargeAuditions || '0') !== '1', link: `https://music.migu.cn/v3/music/song/${s.copyrightId}`,
  tones: (s.rateFormats || s.newRateFormats || []).map((f) => f.formatType),
});
async function miguSignedIn() {
  const cookies = await siteSession().cookies.get({}).catch(() => []);
  return cookies.some((c) => /migu\.cn$/.test(c.domain.replace(/^\./, '')) && /token|userid|uid|passid/i.test(c.name));
}
const migu = {
  name: '咪咕音乐',
  async search(keyword, page = 1) {
    const p = new URLSearchParams({ ua: 'Android_migu', version: '5.0.1', text: keyword, pageNo: String(page), pageSize: '30', searchSwitch: '{"song":1,"album":0,"singer":0,"tagSong":0,"mvSong":0,"songlist":0,"bestShow":1}' });
    const d = await get('http://pd.musicapp.migu.cn/MIGUM2.0/v1.0/content/search_all.do?' + p, MIGU_WEB);
    const r = d.songResultData || {};
    return { items: (r.result || []).map(miguSong), hasMore: Number(r.totalCount || 0) > page * 30 };
  },
  async resolve(song, quality, signal) {
    // Paid ("收费") tracks are only requested for a signed-in account; the platform then decides.
    if (!song.free && !(await miguSignedIn())) throw new Error('这首歌是咪咕的收费歌曲，请在「账号登录」登录有权限的咪咕账号后下载。');
    const tones = [quality >= 3 && 'SQ', quality >= 2 && 'HQ', 'PQ'].filter(Boolean);
    for (const tone of tones) {
      signal?.throwIfAborted();
      const q = new URLSearchParams({ netType: '01', resourceType: '2', contentId: song.id, toneFlag: tone, copyrightId: song.copyrightId || '', songId: song.songId || '', albumId: song.albumId || '' });
      const d = await get('https://c.musicapp.migu.cn/MIGUM2.0/v2.1/content/listen-url?' + q, MIGU_APP, { signal }).catch(() => null);
      let url = d?.data?.url;
      if (!url) continue;
      if (url.startsWith('ftp://')) url = 'https://freetyst.nf.migu.cn/' + url.replace(/^ftp:\/\/[^/]+\//, '');
      const fmt = d.data.formatType || tone;
      return { url, ext: /SQ|ZQ/.test(fmt) ? 'flac' : 'mp3', bitrate: { SQ: 1411, HQ: 320, PQ: 128 }[fmt] || 128 };
    }
    throw new Error('取不到这首歌的地址。');
  },
  async lyrics(song) {
    if (!song.lyricUrl) return '';
    return get(song.lyricUrl.replace(/^http:\/\//, 'https://'), MIGU_WEB, { text: true }).catch(() => '');
  },
  async parseLink() { return null; },
};

const PROVIDERS = { netease, qq, kugou, kuwo, migu, musicdl: musicdl.provider };
// musicdl 较慢（要逐个音源搜索并测试链接），不参与「全网」搜索，只在单独选择、换源和批量匹配时使用
const FAST = ['netease', 'qq', 'kugou', 'kuwo', 'migu'];
const withMusicdl = (ids) => (musicdl.ready() ? [...ids, 'musicdl'] : ids);
const MUSIC_HOSTS = [['music.163.com', 'netease'], ['163cn.tv', 'netease'], ['y.qq.com', 'qq'], ['kugou.com', 'kugou'], ['kuwo.cn', 'kuwo'], ['migu.cn', 'migu']];
function platformOfMusicUrl(url) {
  try {
    const { hostname, protocol } = new URL(url);
    if (['https:', 'http:'].includes(protocol)) return MUSIC_HOSTS.find(([host]) => hostname === host || hostname.endsWith('.' + host))?.[1] || '';
  } catch {}
  return '';
}

// FindMusic 的链接入口覆盖网易云、QQ 与酷狗，由各平台引擎解析歌曲数据。
async function parseMusicLink(url) {
  const platform = platformOfMusicUrl(url);
  if (!platform) return null;
  let link = new URL(url);
  if (platform === 'qq' && link.hostname === 'c6.y.qq.com' && link.pathname === '/base/fcgi-bin/u') {
    link = await expandQQShare(link);
    url = link.href;
  }
  const route = link.pathname + link.hash.split('?')[0];
  const action = /(?:^|\/)(?:playlist|playlist_detail|songlist|playsquare|special)(?:\/|$)/i.test(route) ? 'playlist'
    : /(?:^|\/)(?:album|album_detail)(?:\/|$)/i.test(route) ? 'album' : 'link';
  const result = await withFallback(() => PROVIDERS[platform].parseLink(url),
    () => engine.list(platform, action, url), (r) => r?.items?.length);
  return result && { ...result, platform };
}

async function resolveUrl(song, quality, signal, nativeOnly = false) {
  const provider = PROVIDERS[song?.platform];
  if (!provider || !song.id || song.unavailable) throw new Error('该歌曲暂无可下载的音源。');
  if (!song.free && song.platform === 'kuwo') throw new Error('该歌曲在酷我需要付费，当前无法下载。');
  const native = () => { signal?.throwIfAborted(); return provider.resolve(song, QUALITY[quality] || QUALITY.lossless, signal); };
  if (nativeOnly || song.platform === 'musicdl') return native();
  try {
    const source = await engine.resolve(song, quality in QUALITY ? quality : 'lossless', signal);
    return { ...source, engine: true };
  } catch { return native(); }
}

async function lyricsOf(song, signal) {
  if (signal?.aborted) return '';
  if (song.platform === 'musicdl') return PROVIDERS.musicdl.lyrics(song);
  const lyric = await engine.lyrics(song, signal).catch(() => '');
  if (lyric || signal?.aborted) return lyric;
  return (await PROVIDERS[song.platform]?.lyrics(song).catch(() => '')) || '';
}

// Keep short previews away from auto-matching. Downloaded audio is also checked against known duration.
const isTrialClip = (s) => s.duration > 0 && s.duration < 60;

async function search(platform, keyword, page) {
  if (!keyword.trim()) throw new Error('请输入歌名、歌手或专辑。');
  if (platform === 'all') {
    const ids = FAST;
    const results = await Promise.allSettled(ids.map((id) => search(id, keyword, page)));
    const groups = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
    const unavailable = ids.filter((_id, index) => results[index].status === 'rejected').map((id) => PROVIDERS[id].name);
    const items = [];
    for (let i = 0; groups.some((group) => i < group.items.length); i++) {
      for (const group of groups) if (group.items[i]) items.push(group.items[i]);
    }
    return { items, unavailable, hasMore: groups.some((group) => group.hasMore), hiddenTrials: groups.reduce((n, group) => n + group.hiddenTrials, 0) };
  }
  const p = PROVIDERS[platform];
  if (!p) throw new Error('未知的音乐平台。');
  const query = keyword.trim();
  const result = page > 1 ? await p.search(query, page) : await withFallback(() => p.search(query, page),
    async () => ({ ...await engine.list(platform, 'search', query), hasMore: false }), (r) => r?.items?.length);
  const full = result.items.filter((s) => !isTrialClip(s));
  return { ...result, items: full.length ? full : result.items, hiddenTrials: full.length ? result.items.length - full.length : 0 };
}

// 换源: look for the same song (title + artist, similar length) on the other platforms, free copies first.
const norm = (s) => String(s || '').toLowerCase().replace(/[（(【\[].*?[)）】\]]/g, '').replace(/[\s·・\-_'’"“”,，.。!！?？&、/]+/g, '');
const exactText = (s) => String(s || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const artistNames = (s) => [...new Set(exactText(s).split(/[/,、&]/).map((name) => name.trim()).filter(Boolean))].sort().join('\0');
function isFreeAlternative(song, candidate) {
  const artists = artistNames(song.artist);
  return candidate.platform !== song.platform && candidate.free && !candidate.unavailable && candidate.duration >= 60 && song.duration >= 60
    && Math.abs(candidate.duration - song.duration) <= 3 && exactText(candidate.title) === exactText(song.title)
    && !!artists && artistNames(candidate.artist) === artists;
}
async function findAlternatives(song, { exact = false } = {}) {
  const query = `${song.title} ${String(song.artist).split(/[\/,、&]/)[0]}`.trim();
  const others = withMusicdl(FAST).filter((p) => p !== song.platform);
  const results = await Promise.allSettled(others.map((p) => search(p, query, 1)));
  const title = norm(song.title), artist = norm(String(song.artist).split(/[\/,、&]/)[0]);
  const matches = [];
  results.forEach((r) => {
    if (r.status !== 'fulfilled') return;
    for (const s of r.value.items) {
      if (exact) {
        if (isFreeAlternative(song, s)) matches.push(s);
        continue;
      }
      if (norm(s.title) !== title || !norm(s.artist).includes(artist)) continue;
      if (isTrialClip(s)) continue;
      if (song.duration && s.duration && Math.abs(song.duration - s.duration) > 8) continue;
      matches.push(s);
    }
  });
  return matches.sort((a, b) => Number(b.free) - Number(a.free));
}

// Batch: find the best song for one line of text ("歌名", "歌手 - 歌名" or "歌名 - 歌手").
// The title must appear in the line; the artist matching ranks it higher; covers, DJ / remix /
// accompaniment versions rank lower unless the line asks for them. All platforms are compared, so a
// free cover on one platform never wins over the original on another.
const MATCH_ORDER = ['netease', 'qq', 'kugou', 'kuwo', 'migu'];
const VERSION_MARK = /(dj|remix|伴奏|翻唱|cover|钢琴|吉他|女声|男声|live|现场|demo|铃声|片段|纯音乐|instrumental|karaoke|加速|降调|升调|0\.8x|1\.\dx|原唱)/i;
async function matchLine(line, platform = 'auto') {
  const text = String(line || '').replace(/^\s*\d+[.、)\]]\s*/, '').trim();
  if (!text) throw new Error('空行');
  const query = text.replace(/\s*[-–—|｜/]\s*/g, ' ').trim();
  const whole = norm(text);
  const wantsVersion = VERSION_MARK.test(text);
  const order = platform === 'auto' ? withMusicdl(MATCH_ORDER) : [platform];
  const candidates = [];
  for (const [rank, p] of order.entries()) {
    let items;
    try { items = (await search(p, query, 1)).items; } catch { continue; }
    for (const s of items) {
      const title = norm(s.title);
      if (!title || isTrialClip(s) || s.unavailable || !whole.includes(title)) continue;
      const artistHit = norm(s.artist).length > 0 && String(s.artist).split(/\s*[\/,、&]\s*/).some((a) => norm(a) && whole.includes(norm(a)));
      const rest = whole.replace(title, '');
      let score = artistHit ? 4 : 0;
      if (!rest || artistHit) score += 1; // nothing left unexplained in the line
      if (!wantsVersion && VERSION_MARK.test(`${s.title} ${s.album}`)) score -= 3;
      candidates.push({ s, score, rank });
    }
    // Good enough to stop early: artist matched, no version penalty, and free.
    const perfect = candidates.find((c) => c.score >= 5 && c.s.free);
    if (perfect) return perfect.s;
  }
  if (!candidates.length) throw new Error(platform === 'auto' ? '各平台都没有找到这首歌' : '这个平台没有找到这首歌');
  candidates.sort((a, b) => b.score - a.score || Number(b.s.free) - Number(a.s.free) || a.rank - b.rank);
  return candidates[0].s; // may be a paid copy of the right song: the caller skips or queues it
}

module.exports = { PROVIDERS, search, parseMusicLink, resolveUrl, lyricsOf, platformOfMusicUrl, findAlternatives, isFreeAlternative, matchLine };
