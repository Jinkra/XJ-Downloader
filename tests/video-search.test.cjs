const assert = require('node:assert/strict');
const { test } = require('node:test');

test('视频聚合搜索保留可用平台并过滤重复和非作品页面', async (t) => {
  const electron = require.resolve('electron');
  require(electron);
  const bilibili = { fetch: async () => Response.json({ code: 0, data: { bvid: 'BV1abc', title: '测试视频', duration: 25 } }) };
  const index = { fetch: async () => new Response(`<rss><channel>
    <item><title>猫 &amp; 狗</title><link>https://www.douyin.com/video/123?share=1</link></item>
    <item><title>重复结果</title><link>https://www.douyin.com/video/123</link></item>
    <item><title>话题页</title><link>https://www.douyin.com/hashtag/123</link></item>
    <item><title>伪造域名</title><link>https://douyin.com.example.org/video/123</link></item>
  </channel></rss>`) };
  require.cache[electron].exports = { session: { defaultSession: index, fromPartition: () => bilibili } };
  const ytdlp = require('../src/ytdlp.cjs');
  t.mock.method(ytdlp, 'searchEntries', async (_keyword, platform) => {
    if (platform.id === 'youtube') throw new Error('网络不可用');
    return [{ id: '123' }];
  });
  const { searchVideos } = require('../src/video-search.cjs');
  const result = await searchVideos('猫');
  assert.deepEqual(result.items.map(({ platform, title }) => [platform, title]), [['bilibili', '测试视频'], ['douyin', '猫 & 狗']]);
  assert.deepEqual(result.unavailable, ['YouTube']);
});
