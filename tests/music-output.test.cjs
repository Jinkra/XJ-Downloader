const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const tools = require('../src/tools.cjs');
const ffmpeg = path.resolve(__dirname, '..', 'vendor', 'tools', 'ffmpeg.exe');
tools.ffmpeg = () => ffmpeg;
const platforms = require('../src/platforms.cjs');
let cover;
platforms.siteSession = () => ({ fetch: async () => new Response(cover, { headers: { 'content-type': 'image/jpeg' } }) });
const { convertAudio } = require('../src/media.cjs');

test('免费音源预检使用匿名请求并排除短试听和非音频响应', async (t) => {
  let response;
  t.mock.method(platforms, 'siteSession', () => ({
    fetch: async (_url, { credentials, headers }) => {
      assert.equal(credentials, 'omit');
      assert.equal(headers.Range, 'bytes=0-0');
      return response;
    },
  }));
  const { probeAudio } = require('../src/downloader.cjs');
  const check = () => probeAudio('https://example.com/song.mp3', {}, new AbortController().signal, 2_000_000);
  response = new Response('x', { status: 206, headers: { 'Content-Type': 'audio/mpeg', 'Content-Range': 'bytes 0-0/3000000' } });
  assert.equal(await check(), true);
  response = new Response('x', { status: 206, headers: { 'Content-Type': 'audio/mpeg', 'Content-Range': 'bytes 0-0/400000' } });
  assert.equal(await check(), false);
  response = new Response('验证码', { headers: { 'Content-Type': 'text/html', 'Content-Length': '3000000' } });
  assert.equal(await check(), false);
});

test('将平台文件名下的真实音频转成 WAV 或 MP3，并校验时长', { skip: !existsSync(ffmpeg) }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'xj-audio-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = path.join(dir, '歌曲.平台格式');
  const wav = path.join(dir, '歌曲.wav');
  const mp3 = path.join(dir, '歌曲.mp3');
  const image = path.join(dir, '测试封面.jpg');
  const ff = (...args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true });
  ff('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=62', '-c:a', 'flac', '-f', 'flac', input);
  ff('-f', 'lavfi', '-i', 'color=blue:s=32x32', '-frames:v', '1', image);
  cover = await readFile(image);
  const song = { title: '示例歌曲', artist: '测试歌手', album: '测试专辑', duration: 62, cover: 'https://example.com/cover.jpg' };
  const options = { tags: true, headers: {}, signal: new AbortController().signal };

  await convertAudio(input, wav, 'wav', song, options);
  const wavFile = await readFile(wav);
  assert.equal(wavFile.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wavFile.toString('ascii', 8, 12), 'WAVE');
  assert.ok(wavFile.includes(Buffer.from(song.title)));
  ff('-i', wav, '-f', 'null', '-');

  await convertAudio(input, mp3, 'mp3', song, options);
  const mp3File = await readFile(mp3);
  assert.equal(mp3File.toString('ascii', 0, 3), 'ID3');
  assert.ok(mp3File.includes(Buffer.from('APIC')));
  assert.ok(mp3File.length > 500000);
  ff('-i', mp3, '-map', '0:a:0', '-f', 'null', '-');

  await assert.rejects(convertAudio(input, wav, 'wav', { ...song, duration: 180 }, options), { code: 'AUDIO_INCOMPLETE' });
  await writeFile(input, '这不是音频');
  await assert.rejects(convertAudio(input, wav, 'wav', song, options));
  await assert.rejects(convertAudio(input, wav, 'wav', song, { ...options, signal: AbortSignal.abort() }), { name: 'AbortError' });
});
