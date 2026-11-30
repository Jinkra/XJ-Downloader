const { execFile } = require('node:child_process');
const { existsSync } = require('node:fs');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');
const { app } = require('electron');
const { siteSession } = require('./platforms.cjs');
const { proxyFor } = require('./settings.cjs');
const { musicEngine } = require('./tools.cjs');

const endpoints = {
  netease: 'https://interface.music.163.com/', qq: 'https://u.y.qq.com/',
  kugou: 'https://www.kugou.com/', kuwo: 'https://www.kuwo.cn/', migu: 'https://music.migu.cn/',
};

async function call(platform, request, signal, { anonymous = false } = {}) {
  const exe = musicEngine();
  if (!existsSync(exe)) throw new Error('音乐引擎尚未构建。');
  const cwd = path.join(app.getPath('userData'), 'music-engine');
  await mkdir(cwd, { recursive: true });
  const endpoint = endpoints[platform];
  const decode = request.action === 'decode-migu';
  const [cookies, proxy] = decode ? [[], ''] : await Promise.all([
    anonymous ? [] : siteSession().cookies.get({ url: endpoint }).catch(() => []), proxyFor(endpoint).catch(() => ''),
  ]);
  signal?.throwIfAborted();
  const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
  return new Promise((resolve, reject) => {
    const child = execFile(exe, [], {
      cwd, windowsHide: true, signal, timeout: decode ? 60000 : 15000, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: '' },
    }, (error, stdout) => {
      if (signal?.aborted) return reject(signal.reason);
      if (error) return reject(new Error(error.killed ? '音乐引擎响应超时。' : '音乐引擎未能完成请求。'));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('音乐引擎返回了无效数据。')); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ platform, cookie, ...request }));
  });
}

function proxySong(song) {
  if (song.engineSong) return song.engineSong;
  const extra = {};
  if (song.platform === 'qq') Object.assign(extra, { songmid: song.id, media_mid: song.mediaMid || song.id });
  if (song.platform === 'kugou') Object.assign(extra, {
    hash: song.id, file_hash: song.hashes?.std || song.id, sq_hash: song.hashes?.sq || '',
    hq_hash: song.hashes?.hq || '', album_id: String(song.albumId || ''),
  });
  if (song.platform === 'migu') Object.assign(extra, {
    content_id: song.id, copyright_id: song.copyrightId || '', song_id: String(song.songId || ''), resource_type: '2',
  });
  return { id: song.id, album_id: String(song.albumId || ''), duration: song.duration, is_vip: !song.free, extra };
}

function resultSong(platform, item) {
  const { id, name, artist, album, duration, cover, link, album_id, extra, is_vip, is_invalid } = item;
  return {
    platform, id: platform === 'migu' ? extra?.content_id || id : id,
    title: name, artist, album, duration, cover, link, unavailable: !!is_invalid,
    free: !is_vip && !is_invalid && !(platform === 'kugou' && Number(extra?.privilege) >= 10),
    engineSong: { id, album_id, duration, extra, is_vip },
  };
}

async function list(platform, action, value) {
  const result = await call(platform, { action, value });
  return { title: result.title, items: (result.items || []).map((item) => resultSong(platform, item)).filter((song) => song.id && song.title) };
}

async function resolve(song, quality, signal, options) {
  const result = await call(song.platform, { action: 'resolve', song: proxySong(song), quality }, signal, options);
  const { fileKey, ...source } = result;
  if (fileKey) source.decode = (file, abort) => call(song.platform, { action: 'decode-migu', file, fileKey }, abort);
  return source;
}

const lyrics = (song, signal) => call(song.platform, { action: 'lyrics', song: proxySong(song) }, signal);

module.exports = { list, resolve, lyrics };
