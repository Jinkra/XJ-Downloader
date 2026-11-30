const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

const electronPath = require.resolve('electron');
require(electronPath);

test('QQ 分享链接展开后按数字 ID 读取详情，旧版 MID 链接仍可用', async () => {
  let redirectTo = 'https://i.y.qq.com/v8/playsong.html?songid=12345';
  const requests = [];
  const session = {
    async fetch(url) {
      requests.push(new URL(url).search);
      return Response.json({ data: [{ mid: '00abc123', name: '测试歌曲', pay: { pay_play: 1 } }] });
    },
  };
  require.cache[electronPath].exports = {
    session: { fromPartition: () => session },
    net: { request(options) {
      assert.equal(options.redirect, 'manual');
      const request = new EventEmitter();
      request.end = () => request.emit('redirect', 302, 'GET', redirectTo);
      request.followRedirect = () => assert.fail('不应访问未验证或已经识别的目标页');
      request.abort = () => {};
      return request;
    } },
  };
  const { parseMusicLink } = require('../src/music.cjs');
  const short = 'https://c6.y.qq.com/base/fcgi-bin/u?__=example';
  const result = await parseMusicLink(short);
  assert.equal(result.platform, 'qq');
  assert.equal(result.items[0].id, '00abc123');
  assert.equal(result.items[0].free, false);
  await parseMusicLink('https://y.qq.com/n/ryqq_v2/songDetail/12345');
  await parseMusicLink('https://y.qq.com/n/ryqq/songDetail/00abc123');
  redirectTo = 'https://y.qq.com.example.org/?songid=12345';
  await assert.rejects(parseMusicLink(short), /跳转地址无效/);
  assert.deepEqual(requests, ['?songid=12345&format=json', '?songid=12345&format=json', '?songmid=00abc123&format=json']);
});

test('自动换源要求同标题、全体歌手一致、时长匹配且可免费获取', async (t) => {
  const { findAlternatives, PROVIDERS } = require('../src/music.cjs');
  const song = { platform: 'qq', title: 'Hey Hey', artist: 'BYNON / Bishøp', duration: 197 };
  const match = { ...song, id: '1', platform: 'netease', free: true, artist: 'BISHØP、BYNON', duration: 198 };
  for (const [platform, provider] of Object.entries(PROVIDERS)) {
    if (platform === song.platform) continue;
    const items = platform === 'netease' ? [
      match,
      { ...match, id: '2', artist: 'BYNON' },
      { ...match, id: '3', title: 'Hey Hey (Remix)' },
      { ...match, id: '4', duration: 224 },
      { ...match, id: '5', free: false },
      { ...match, id: '6', duration: 0 },
    ] : [];
    t.mock.method(provider, 'search', async () => ({ items }));
  }
  assert.deepEqual(await findAlternatives(song, { exact: true }), [match]);
});

test('全网音乐搜索交错展示各平台，并保留部分平台失败前的结果', async (t) => {
  const { search, PROVIDERS } = require('../src/music.cjs');
  const engine = require('../src/music-engine.cjs');
  t.mock.method(engine, 'list', async () => { throw new Error('搜索暂未响应'); });
  for (const [platform, provider] of Object.entries(PROVIDERS)) {
    t.mock.method(provider, 'search', async () => {
      if (platform === 'migu') throw new Error('平台超时');
      return { items: [1, 2].map((id) => ({ id: String(id), platform, duration: 197 })), hasMore: platform === 'qq' };
    });
  }
  const result = await search('all', '示例', 1);
  assert.deepEqual(result.items.slice(0, 4).map((song) => song.platform), ['netease', 'qq', 'kugou', 'kuwo']);
  assert.equal(result.items.length, 8);
  assert.equal(result.hasMore, true);
  assert.deepEqual(result.unavailable, ['咪咕音乐']);
});
