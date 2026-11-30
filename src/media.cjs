// Optional post-processing: re-encode to H.264 for universal playback, and save the cover image.
const { spawn } = require('node:child_process');
const { rename, rm, writeFile, stat } = require('node:fs/promises');
const path = require('node:path');
const { ffmpeg } = require('./tools.cjs');
const { siteSession } = require('./platforms.cjs');
const { DESKTOP_UA } = require('./sites/sniffer.cjs');

const NEEDS_TRANSCODE = new Set(['AV1', 'VP9', 'H.265']);

// Re-encode a video to H.264 + AAC in an MP4 the built-in Windows player can open.
// Lossy and CPU-heavy, so it only runs when the user turns it on and the codec needs it.
async function transcodeToH264(input, durationSec, onProgress, register) {
  // H.264 needs roughly twice the bitrate of AV1/H.265 for the same look; spending more than that
  // only makes the file bigger, since quality can never exceed the source. Cap at 2x the source rate.
  const bytes = await stat(input).then((s) => s.size).catch(() => 0);
  const sourceKbps = durationSec > 0 && bytes ? (bytes * 8) / durationSec / 1000 : 0;
  const capKbps = sourceKbps ? Math.max(1500, Math.round(sourceKbps * 2)) : 0;
  const rate = capKbps ? ['-maxrate', `${capKbps}k`, '-bufsize', `${capKbps * 2}k`] : [];
  return new Promise((resolve, reject) => {
    const { dir, name } = path.parse(input);
    const output = path.join(dir, name + '.h264.mp4');
    const child = spawn(ffmpeg(), [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', input,
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', ...rate, '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart',
      '-progress', 'pipe:1', output,
    ], { windowsHide: true });
    let canceled = false;
    register?.(() => { canceled = true; try { child.kill('SIGKILL'); } catch {} });
    let err = '';
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        const m = line.match(/^out_time_ms=(\d+)/);
        if (m && durationSec > 0) onProgress(Math.min(0.99, Number(m[1]) / 1e6 / durationSec));
      }
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', async (code) => {
      if (canceled) { await rm(output, { force: true }).catch(() => {}); return reject(new Error('已取消。')); }
      if (code !== 0) { await rm(output, { force: true }).catch(() => {}); return reject(new Error('转码失败：' + err.slice(-200))); }
      try {
        // Same name as the source, always with .mp4 (an .mkv source becomes .mp4).
        const target = path.join(dir, name + '.mp4');
        await rm(input, { force: true });
        await rename(output, target);
        resolve(target);
      } catch (error) { reject(error); }
    });
  });
}

// Save a cover image next to the video (native platforms; yt-dlp writes its own).
async function saveCover(url, headers, videoFile) {
  if (!url) return;
  const target = videoFile.replace(/\.[^.]+$/, '') + '.jpg';
  try {
    const res = await siteSession().fetch(url.replace(/^http:\/\//, 'https://'), {
      headers: { 'User-Agent': DESKTOP_UA, ...headers }, redirect: 'follow',
    });
    if (!res.ok) return;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > 64) await writeFile(target, buffer);
  } catch {}
}

const sizeOf = (file) => stat(file).then((s) => s.size).catch(() => 0);

function runFfmpeg(args, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-progress', 'pipe:1', ...args], { windowsHide: true });
    const abort = () => child.kill('SIGKILL');
    signal.addEventListener('abort', abort, { once: true });
    let err = '';
    let progress = '';
    let spawnError;
    child.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    child.stdout.on('data', (d) => { progress = (progress + d).slice(-1000); });
    child.on('error', (error) => { spawnError = error; });
    child.on('close', (code) => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) return reject(signal.reason);
      if (spawnError) return reject(spawnError);
      if (code !== 0) return reject(new Error(err.trim() || 'FFmpeg 转码失败'));
      const samples = [...progress.matchAll(/^out_time_us=(\d+)\r?$/gm)];
      resolve(Number(samples.at(-1)?.[1] || 0) / 1e6);
    });
  });
}

// FFmpeg probes the actual bytes, including playable audio delivered with a platform-specific suffix.
async function convertAudio(input, output, format, song, { tags: embedTags, headers, signal }) {
  const rawCover = path.join(path.dirname(output), 'cover-source');
  const cover = path.join(path.dirname(output), 'cover.jpg');
  const tags = [];
  if (embedTags) {
    for (const [key, value] of Object.entries({ title: song.title, artist: song.artist, album: song.album })) {
      if (value) tags.push('-metadata', `${key}=${value}`);
    }
  }
  let hasCover = false;
  if (format === 'mp3' && embedTags && song.cover) {
    try {
      const res = await siteSession().fetch(song.cover, {
        headers: { 'User-Agent': DESKTOP_UA, ...headers }, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      });
      if (res.ok && /^image\//i.test(res.headers.get('content-type') || '')) {
        await writeFile(rawCover, Buffer.from(await res.arrayBuffer()));
        await runFfmpeg(['-protocol_whitelist', 'file', '-i', rawCover, '-frames:v', '1', '-c:v', 'mjpeg', '-update', '1', cover], signal);
        hasCover = true;
      }
    } catch {}
  }
  const codec = format === 'mp3'
    ? ['-c:a', 'libmp3lame', '-q:a', '0', '-id3v2_version', '3']
    : ['-c:a', 'pcm_s24le', '-rf64', 'auto'];
  const convert = (attach) => runFfmpeg([
    '-xerror', '-protocol_whitelist', 'file', '-i', input,
    ...(attach ? ['-protocol_whitelist', 'file', '-i', cover] : []),
    '-map', '0:a:0', '-map_metadata', embedTags ? '0' : '-1', ...tags, ...codec,
    ...(attach ? ['-map', '1:v:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic'] : []),
    '-f', format, output,
  ], signal);
  let duration;
  try { duration = await convert(hasCover); } catch (error) {
    if (!hasCover || signal.aborted) throw error;
    duration = await convert(false);
  }
  if (duration > 0 && song.duration >= 60 && duration < Math.min(song.duration - 12, song.duration * 0.9)) {
    const error = new Error('平台只返回了试听片段或不完整的音源。');
    error.code = 'AUDIO_INCOMPLETE';
    throw error;
  }
}

module.exports = { transcodeToH264, saveCover, convertAudio, NEEDS_TRANSCODE, sizeOf };
