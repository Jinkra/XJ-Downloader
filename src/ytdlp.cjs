// yt-dlp engine: YouTube, X, TikTok, Bilibili and the long tail of sites yt-dlp supports.
const { spawn } = require('node:child_process');
const { ensureYtdlp, jsRuntime, ffmpeg } = require('./tools.cjs');
const { cookieFile } = require('./platforms.cjs');
const { proxyFor } = require('./settings.cjs');

async function baseArgs(url, platform) {
  const args = ['--no-playlist', '--no-warnings', '--encoding', 'utf-8', '--ffmpeg-location', ffmpeg()];
  const runtime = jsRuntime();
  args.push('--no-js-runtimes', '--js-runtimes', runtime.arg);
  const proxy = await proxyFor(url);
  if (proxy) args.push('--proxy', proxy);
  const cookies = await cookieFile(platform);
  if (cookies) args.push('--cookies', cookies);
  return { args, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', ...runtime.env } };
}

function run(exe, args, env, { onLine, timeout } = {}) {
  const child = spawn(exe, args, { env, windowsHide: true });
  let stdout = '', stderr = '', buffer = '';
  const promise = new Promise((resolve, reject) => {
    const timer = timeout && setTimeout(() => { kill(child); reject(new Error('解析超时，请检查网络或代理设置。')); }, timeout);
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stdout += onLine ? '' : text;
      if (!onLine) return;
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      lines.forEach(onLine);
    });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); if (stderr.length > 20000) stderr = stderr.slice(-20000); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (onLine && buffer) onLine(buffer);
      if (code === 0) resolve(stdout);
      else reject(new Error(friendlyError(stderr) || `解析引擎退出（代码 ${code}）`));
    });
  });
  promise.child = child;
  return promise;
}

function kill(child) {
  if (!child || child.exitCode !== null) return;
  spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill());
}

function friendlyError(stderr) {
  const line = (stderr.match(/ERROR:.*$/m) || [stderr.trim().split('\n').pop() || ''])[0];
  const rules = [
    [/Unsupported URL/i, '暂不支持这个链接，请确认是视频详情页或分享链接。'],
    [/Sign in to confirm|confirm you.re not a bot/i, 'YouTube 要求验证身份：请在设置 → 账号登录中登录 YouTube 后重试。'],
    [/Private video|members-only|This video is private/i, '这是私密或会员专属视频，请先登录有权限的账号。'],
    [/geo.?restrict|not available in your country|地区/i, '该视频有地区限制，请切换代理节点后重试。'],
    [/timed out|getaddrinfo|Connection refused|Unable to download webpage|WinError 10060|Failed to resolve|Connection aborted|SSL/i, '无法连接到该平台。海外平台（YouTube / X / TikTok）需要可用代理，请在设置里检查网络代理。'],
    [/No video could be found|no video formats|Requested format is not available/i, '没有找到可下载的视频，可能是图文帖或已被删除。'],
    [/HTTP Error 4(03|12)/i, '平台拒绝了请求，请登录账号或稍后重试。'],
    [/HTTP Error 404|does not exist|deleted|removed/i, '视频不存在或已被删除。'],
    [/Fresh cookies|cookies/i, '该平台需要登录信息，请在设置 → 账号登录中登录后重试。'],
  ];
  for (const [pattern, message] of rules) if (pattern.test(line) || pattern.test(stderr)) return message + `\n（${line.replace(/^ERROR:\s*/, '').slice(0, 200)}）`;
  return line.replace(/^ERROR:\s*/, '').slice(0, 300);
}

const codecName = (c = '') => {
  c = c.toLowerCase();
  if (c.startsWith('av01')) return 'AV1';
  if (c.startsWith('vp09') || c.startsWith('vp9')) return 'VP9';
  if (c.startsWith('hev') || c.startsWith('hvc') || c.includes('265')) return 'H.265';
  if (c.startsWith('avc') || c.includes('264')) return 'H.264';
  if (c.startsWith('mp4a')) return 'AAC';
  if (c.startsWith('opus')) return 'Opus';
  return c ? c.split('.')[0].toUpperCase() : '';
};
const sizeOf = (f) => f && (f.filesize || f.filesize_approx || 0);

// Turn yt-dlp's format list into a few clear choices, best first.
function buildChoices(info) {
  const formats = info.formats || [];
  const video = formats.filter((f) => f.vcodec && f.vcodec !== 'none' && f.height);
  const audio = formats.filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'));
  const bestAudio = audio.slice().sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))[0];
  const picked = info.requested_formats || (info.format_id ? [info] : []);
  const pickedVideo = picked.find((f) => f.vcodec && f.vcodec !== 'none');
  const choices = [];
  if (pickedVideo || video.length) {
    const v = pickedVideo || video[video.length - 1];
    choices.push({
      id: 'best', format: 'bv*+ba/b', best: true, height: v.height, label: `原画 · ${v.height}p${v.fps > 30 ? v.fps : ''}`,
      detail: [codecName(v.vcodec), picked.length > 1 ? codecName(picked.find((f) => f !== v)?.acodec) : codecName(v.acodec)].filter(Boolean).join(' + '),
      size: picked.reduce((s, f) => s + sizeOf(f), 0),
    });
  }
  const heights = [...new Set(video.map((f) => f.height))].sort((a, b) => b - a);
  for (const h of heights) {
    if (choices[0] && h === choices[0].height) continue;
    const candidates = video.filter((f) => f.height === h).sort((a, b) => (b.tbr || 0) - (a.tbr || 0));
    const v = candidates[0];
    const muxed = v.acodec && v.acodec !== 'none';
    choices.push({ id: 'h' + h, format: `bv*[height=${h}]+ba/b[height=${h}]`, height: h, label: `${h}p${v.fps > 30 ? v.fps : ''}`,
      detail: codecName(v.vcodec), size: sizeOf(v) + (muxed ? 0 : sizeOf(bestAudio)) });
  }
  if (video.some((f) => codecName(f.vcodec) === 'H.264') && choices[0] && choices[0].detail && !choices[0].detail.startsWith('H.264')) {
    const best264 = video.filter((f) => codecName(f.vcodec) === 'H.264').sort((a, b) => b.height - a.height || (b.tbr || 0) - (a.tbr || 0))[0];
    choices.splice(1, 0, { id: 'h264', format: 'bv*[vcodec^=avc]+ba[acodec^=mp4a]/bv*[vcodec^=avc]+ba/b', height: best264.height,
      label: `兼容模式 · ${best264.height}p`, detail: 'H.264，旧播放器也能播放', size: sizeOf(best264) + sizeOf(bestAudio) });
  }
  if (bestAudio) choices.push({ id: 'audio', format: 'ba/b', audio: true, label: '仅音频 · 原始音轨', detail: codecName(bestAudio.acodec), size: sizeOf(bestAudio) });
  if (!choices.length) choices.push({ id: 'best', format: 'b', best: true, label: '默认画质', detail: '', size: sizeOf(info) });
  return choices.slice(0, 8);
}

async function parse(url, platform) {
  const exe = await ensureYtdlp();
  const { args, env } = await baseArgs(url, platform);
  const output = await run(exe, ['-J', '--format', 'bv*+ba/b', ...args, url], env, { timeout: 120000 });
  const info = JSON.parse(output);
  if (info._type === 'playlist') throw new Error('这是合集或播放列表链接，请打开其中一个视频再复制链接。');
  return {
    engine: 'ytdlp', platform: platform.id, platformName: platform.name, url: info.webpage_url || url, id: info.id,
    title: info.title || info.id, author: info.uploader || info.channel || info.creator || '', duration: info.duration || 0,
    thumbnail: (info.thumbnail || '').replace(/^http:\/\//, 'https://'), choices: buildChoices(info),
  };
}

// Download one choice; reports progress as { phase, downloaded, total, speed }.
async function download(task, onProgress, register) {
  const exe = await ensureYtdlp();
  const { args, env } = await baseArgs(task.url, task.platformRef);
  const streams = new Map();
  let file = '';
  const template = 'download:XJP|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(info.format_id)s';
  const runArgs = [...args, '-f', task.format, '--merge-output-format', 'mp4/mkv', '-N', '8', '--no-mtime', '--windows-filenames',
    '--newline', '--progress', '--progress-template', template, '--no-simulate', '--print', 'after_move:XJFILE|%(filepath)s',
    '-P', task.dir, '-o', '%(title).120B [%(id)s].%(ext)s', task.url];
  const job = run(exe, runArgs, env, {
    onLine(line) {
      if (line.startsWith('XJP|')) {
        const [, status, done, total, estimate, speed, formatId] = line.split('|');
        const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
        streams.set(formatId, { done: n(done), total: n(total) || n(estimate) });
        let sumDone = 0, sumTotal = 0;
        for (const s of streams.values()) { sumDone += s.done; sumTotal += s.total; }
        // --print makes yt-dlp quiet, so a finished last stream is the only sign that merging starts.
        const phase = status === 'finished' && task.format.includes('+') && streams.size >= 2 ? 'merging' : 'downloading';
        onProgress({ phase, downloaded: sumDone, total: sumTotal, speed: status === 'finished' ? 0 : n(speed) });
      } else if (/^\[(Merger|VideoConvertor|FixupM3u8|FixupM4a|ExtractAudio)\]/.test(line)) {
        onProgress({ phase: 'merging' });
      } else if (line.startsWith('XJFILE|')) {
        file = line.slice(7).trim();
      }
    },
  });
  register(() => kill(job.child));
  await job;
  return file;
}

async function selfUpdate() {
  const exe = await ensureYtdlp();
  const env = { ...process.env, PYTHONUTF8: '1' };
  const proxy = await proxyFor('https://github.com/');
  const args = ['-U', ...(proxy ? ['--proxy', proxy] : [])];
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { env, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out.trim().split('\n').pop()) : reject(new Error(friendlyError(out) || '更新失败，请检查网络。'))));
  });
}

module.exports = { parse, download, selfUpdate, kill, friendlyError };
