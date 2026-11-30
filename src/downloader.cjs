// Direct downloader for the native extractors: parallel HTTP range requests through the
// signed-in site session, then (only if the streams come separately) a lossless ffmpeg mux.
const { spawn } = require('node:child_process');
const { open, rename, rm, mkdir, stat } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { siteSession } = require('./platforms.cjs');
const { DESKTOP_UA } = require('./sites/sniffer.cjs');
const { ffmpeg } = require('./tools.cjs');

const PARTS = 8;
const MIN_SPLIT = 4 * 1024 * 1024;

function safeName(text, max = 80) {
  const clean = String(text || '').replace(/[\\/:*?"<>|\u0000-\u001f#]+/g, ' ').replace(/\s+/g, ' ').trim();
  const cut = [...clean].slice(0, max).join('').replace(/[. ]+$/, '');
  return cut || '视频';
}

// Names handed to downloads still in progress: two parallel tasks with the same title would
// otherwise pick the same path (the file does not exist yet) and overwrite each other.
const reserved = new Set();
const taken = (p) => existsSync(p) || existsSync(p + '.part') || reserved.has(p.toLowerCase());
function uniquePath(file) {
  let candidate = file;
  const { dir, name, ext } = path.parse(file);
  for (let i = 1; taken(candidate); i++) candidate = path.join(dir, `${name} (${i})${ext}`);
  reserved.add(candidate.toLowerCase());
  return candidate;
}
const releasePath = (file) => { if (file) reserved.delete(String(file).toLowerCase()); };

async function request(url, headers, signal, range, credentials) {
  // Chromium blocks (ERR_BLOCKED_BY_CLIENT) an https Referer sent to a plain-http URL: drop it there.
  const safe = { ...headers };
  if (/^http:/i.test(url) && /^https:/i.test(safe.Referer || '')) delete safe.Referer;
  const res = await siteSession().fetch(url, {
    headers: { 'User-Agent': DESKTOP_UA, Accept: '*/*', ...safe, ...(range ? { Range: range } : {}) },
    signal, credentials, redirect: 'follow', bypassCustomProtocolHandlers: true,
  });
  if (!res.ok) { res.body?.cancel?.().catch?.(() => {}); throw new Error(`HTTP ${res.status}`); }
  return res;
}

async function probeAudio(url, headers, signal, minimumBytes) {
  const res = await request(url, headers, signal, 'bytes=0-0', 'omit');
  try {
    const type = res.headers.get('content-type') || '';
    const range = res.headers.get('content-range');
    const bytes = Number(res.status === 206 ? range?.split('/').at(-1) : res.headers.get('content-length'));
    return /^(?:audio\/|application\/(?:octet-stream|ogg)\b)/i.test(type) && bytes >= minimumBytes;
  } finally { await res.body?.cancel().catch(() => {}); }
}

// Downloads url into file; reports bytes through onBytes(delta, total).
async function fetchFile(urls, headers, file, signal, onBytes) {
  let lastError;
  for (const url of urls) {
    try {
      await fetchOne(url, headers, file, signal, onBytes);
      return;
    } catch (error) {
      if (signal.aborted) throw error;
      lastError = error;
    }
  }
  throw new Error('下载失败：' + (lastError?.message || '所有线路都不可用'));
}

async function fetchOne(url, headers, file, signal, onBytes) {
  const probe = await request(url, headers, signal, 'bytes=0-0');
  const range = probe.headers.get('content-range');
  const total = range ? Number(range.split('/')[1]) : Number(probe.headers.get('content-length') || 0);
  const ranged = probe.status === 206 && total > 0;
  const temp = file + '.part';
  const fh = await open(temp, 'w');
  try {
    if (!ranged) {
      // Server ignored Range: it is sending the whole file, so stream it as is.
      onBytes(0, total);
      let pos = 0;
      for await (const chunk of probe.body) { await fh.write(chunk, 0, chunk.length, pos); pos += chunk.length; onBytes(chunk.length, total); }
    } else {
      await probe.body?.cancel?.().catch(() => {});
      onBytes(0, total);
      const count = total > MIN_SPLIT ? PARTS : 1;
      const size = Math.ceil(total / count);
      const jobs = [];
      for (let i = 0; i < count; i++) {
        const start = i * size, end = Math.min(total, start + size) - 1;
        if (start <= end) jobs.push(fetchPart(url, headers, fh, start, end, signal, (n) => onBytes(n, total)));
      }
      await Promise.all(jobs);
    }
  } catch (error) {
    await fh.close().catch(() => {});
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
  await fh.close();
  if (ranged) {
    const { size } = await stat(temp);
    if (size !== total) throw new Error('文件大小不一致');
  }
  await rename(temp, file);
}

async function fetchPart(url, headers, fh, start, end, signal, onBytes) {
  let pos = start;
  for (let attempt = 0; attempt < 4 && pos <= end; attempt++) {
    try {
      const res = await request(url, headers, signal, `bytes=${pos}-${end}`);
      if (res.status !== 206) throw new Error('服务器不支持断点');
      for await (const chunk of res.body) {
        const take = Math.min(chunk.length, end - pos + 1);
        if (take <= 0) break;
        await fh.write(chunk, 0, take, pos);
        pos += take; onBytes(take);
      }
    } catch (error) {
      if (signal.aborted) throw error;
      if (attempt === 3) throw error;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
}

function mux(video, audio, output) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', video, '-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', output], { windowsHide: true });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('合并音视频失败：' + err.slice(-200)))));
  });
}

async function download(task, onProgress, register) {
  const controller = new AbortController();
  register(() => controller.abort());
  const { choice } = task;
  const base = `${safeName(task.title)} [${task.id}]`;
  let done = 0, total = 0;
  const known = new Set();
  let lastTick = Date.now(), lastBytes = 0, speed = 0;
  const report = (key) => (delta, size) => {
    if (size && !known.has(key)) { known.add(key); total += size; }
    done += delta;
    const now = Date.now();
    if (now - lastTick > 500) { speed = (done - lastBytes) / ((now - lastTick) / 1000); lastTick = now; lastBytes = done; }
    onProgress({ phase: 'downloading', downloaded: done, total, speed });
  };
  await mkdir(task.dir, { recursive: true });

  if (choice.images) {
    const folder = uniquePath(path.join(task.dir, base));
    await mkdir(folder, { recursive: true });
    let index = 0;
    const queue = [...choice.streams];
    const worker = async () => {
      while (queue.length) {
        const s = queue.shift();
        const name = `${String(s.index || ++index).padStart(2, '0')}.${s.ext || 'jpg'}`;
        await fetchFile(s.urls, choice.headers, path.join(folder, name), controller.signal, report(name));
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return folder;
  }

  const av = choice.streams.find((s) => s.kind === 'av');
  if (av) {
    const file = uniquePath(path.join(task.dir, `${base}.${av.ext || 'mp4'}`));
    try { await fetchFile(av.urls, choice.headers, file, controller.signal, report('av')); } finally { releasePath(file); }
    return file;
  }
  const v = choice.streams.find((s) => s.kind === 'video');
  const a = choice.streams.find((s) => s.kind === 'audio');
  const vTemp = path.join(task.dir, `.${task.taskId}.video`);
  const aTemp = path.join(task.dir, `.${task.taskId}.audio`);
  try {
    await Promise.all([
      fetchFile(v.urls, choice.headers, vTemp, controller.signal, report('v')),
      a ? fetchFile(a.urls, choice.headers, aTemp, controller.signal, report('a')) : null,
    ]);
    const file = uniquePath(path.join(task.dir, `${base}.mp4`));
    onProgress({ phase: 'merging' });
    try { if (a) await mux(vTemp, aTemp, file); else await rename(vTemp, file); } finally { releasePath(file); }
    return file;
  } finally {
    await rm(vTemp, { force: true }).catch(() => {});
    await rm(aTemp, { force: true }).catch(() => {});
  }
}

module.exports = { download, safeName, fetchFile, probeAudio, uniquePath, releasePath };
