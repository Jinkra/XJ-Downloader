// 视频 / 音频剪辑：本地文件预览（xjclip:// 协议，支持 Range 拖动进度）、音频波形、FFmpeg 裁剪。
const { protocol } = require('electron');
const { spawn } = require('node:child_process');
const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const { Readable } = require('node:stream');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ffmpeg } = require('./tools.cjs');
const { siteSession } = require('./platforms.cjs');

const SCHEME = 'xjclip';
const VIDEO_EXT = ['mp4', 'mkv', 'webm', 'mov', 'flv', 'avi', 'm4v', 'ts'];
const AUDIO_EXT = ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wma'];
const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime', ts: 'video/mp2t',
  mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg' };

// 只提供用户在对话框里选过的文件，页面不能借此读取任意路径
const opened = new Map(); // token -> absolute path

// 必须在 app ready 之前调用
function registerScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);
}

function handleProtocol() {
  protocol.handle(SCHEME, async (request) => {
    const file = opened.get(new URL(request.url).hostname);
    if (!file) return new Response('Not found', { status: 404 });
    // 试听：转发到在线音频地址，并带上平台要求的 Referer 等请求头（页面自己设不了这些头）
    if (typeof file === 'object') {
      const range = request.headers.get('range');
      const res = await siteSession().fetch(file.url, { headers: { ...file.headers, ...(range ? { Range: range } : {}) } });
      return new Response(res.body, { status: res.status, headers: res.headers });
    }
    const { size } = await stat(file);
    const type = MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
    const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
    if (!range) {
      return new Response(Readable.toWeb(createReadStream(file)), { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' } });
    }
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(createReadStream(file, { start, end })), { status: 206, headers: {
      'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' } });
  });
}

// 只保留最近的几个试听地址
function openRemote(url, headers = {}) {
  if (!/^https?:\/\//i.test(url)) throw new Error('试听地址无效。');
  for (const [token, value] of opened) if (typeof value === 'object') { opened.delete(token); break; }
  const token = randomUUID().replace(/-/g, '');
  opened.set(token, { url, headers });
  return `${SCHEME}://${token}/`;
}

function openFile(file) {
  const token = randomUUID().replace(/-/g, '');
  opened.set(token, file);
  return { token, url: `${SCHEME}://${token}/`, path: file, name: path.basename(file) };
}

function run(args, { onStdout, register } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg(), args, { windowsHide: true });
    let canceled = false;
    register?.(() => { canceled = true; try { child.kill('SIGKILL'); } catch {} });
    let err = '';
    if (onStdout) child.stdout.on('data', onStdout);
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (canceled) return reject(new Error('已取消。'));
      if (code !== 0) return reject(new Error('FFmpeg 处理失败：' + err.trim().split(/\r?\n/).slice(-2).join(' ')));
      resolve();
    });
  });
}

// 用 FFmpeg 解码为单声道 8-bit 低采样率 PCM，再按柱数取峰值，任何格式都能画波形
async function waveform(token, bars = 1200) {
  const file = opened.get(token);
  if (!file) throw new Error('文件已失效，请重新选择。');
  const chunks = [];
  await run(['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '4000', '-f', 'u8', 'pipe:1'],
    { onStdout: (chunk) => chunks.push(chunk) });
  const pcm = Buffer.concat(chunks);
  const step = Math.max(1, Math.floor(pcm.length / bars));
  const peaks = [];
  for (let i = 0; i < pcm.length; i += step) {
    let peak = 0;
    const end = Math.min(pcm.length, i + step);
    for (let j = i; j < end; j++) peak = Math.max(peak, Math.abs(pcm[j] - 128));
    peaks.push(+(peak / 128).toFixed(3));
  }
  return { peaks, duration: pcm.length / 4000 };
}

const stamp = (sec) => {
  const s = Math.floor(sec);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}m${String(s % 60).padStart(2, '0')}s`;
};

// 精确模式重新编码，起止点逐帧准确；快速模式直接复制码流，无损但视频只能从关键帧开始
async function cut(token, start, end, { accurate = false, onProgress, register } = {}) {
  const file = opened.get(token);
  if (!file) throw new Error('文件已失效，请重新选择。');
  start = Math.max(0, Number(start) || 0); end = Number(end) || 0;
  if (!(end > start)) throw new Error('结束时间必须晚于开始时间。');
  const { dir, name, ext } = path.parse(file);
  const isVideo = VIDEO_EXT.includes(ext.slice(1).toLowerCase());
  const output = path.join(dir, `${name}_剪辑_${stamp(start)}-${stamp(end)}${ext}`);
  const codec = !accurate ? ['-c', 'copy', '-avoid_negative_ts', 'make_zero']
    : isVideo ? ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k']
      : []; // 音频精确模式：按输出扩展名使用 FFmpeg 默认编码器
  const length = end - start;
  let buffer = '';
  await run(['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(start), '-i', file, '-t', String(length), ...(isVideo ? ['-map', '0:v:0?', '-map', '0:a?'] : ['-map', '0:a']),
    ...codec, '-progress', 'pipe:1', output], {
    register,
    onStdout: (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        const m = line.match(/^out_time_ms=(\d+)/);
        if (m) onProgress?.(Math.min(0.99, Number(m[1]) / 1e6 / length));
      }
    },
  });
  onProgress?.(1);
  return output;
}

module.exports = { registerScheme, handleProtocol, openFile, openRemote, waveform, cut, VIDEO_EXT, AUDIO_EXT };
