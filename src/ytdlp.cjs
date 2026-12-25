// yt-dlp engine: YouTube, X, TikTok, Bilibili and the long tail of sites yt-dlp supports.
const { spawn } = require('node:child_process');
const { ensureYtdlp, jsRuntime, ffmpeg } = require('./tools.cjs');
const { cookieFile } = require('./platforms.cjs');
const { proxyFor, getSettings } = require('./settings.cjs');
const { resolutionLabel } = require('./quality.cjs');
const fps = (f) => (f.fps > 30 ? ` ${Math.round(f.fps)}fps` : '');

async function baseArgs(url, platform) {
  const args = ['--no-playlist', '--no-warnings', '--encoding', 'utf-8', '--ffmpeg-location', ffmpeg()];
  const runtime = jsRuntime();
  args.push('--no-js-runtimes', '--js-runtimes', runtime.arg);
  const proxy = await proxyFor(url);
  if (proxy || getSettings().proxyMode === 'none') args.push('--proxy', proxy);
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
    // 平台改版后旧引擎常见的报错：提取失败、签名解析失败、提示升级 yt-dlp
    [/Unable to extract|Signature extraction failed|nsig|n challenge|Unable to decode|player response|please report this issue|Confirm you are on the latest version|yt-dlp -U|KeyError|Traceback/i, '解析引擎可能需要更新：平台改版后旧版引擎无法解析。'],
    [/Sign in to confirm|confirm you.re not a bot/i, 'YouTube 要求验证身份：请在账号登录中登录 YouTube 后重试，或切换代理节点。'],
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

// Codec order inside one resolution. Compatible: plays in every Windows player out of the box.
// Efficient: smallest files first (yt-dlp's own preference), may need codec extensions.
const RANK = {
  compatible: { 'H.264': 0, 'H.265': 1, VP9: 2, AV1: 3 },
  efficient: { AV1: 0, VP9: 1, 'H.265': 2, 'H.264': 3 },
};
const rankOf = (mode, f) => RANK[mode][codecName(f.vcodec)] ?? 9;

// Turn yt-dlp's format list into a few clear choices, best first. Each choice names exact
// format IDs, so what is downloaded is exactly what the label says.
function buildChoices(info, mode = 'compatible') {
  const formats = info.formats || [];
  const video = formats.filter((f) => f.vcodec && f.vcodec !== 'none' && f.height && f.format_id);
  const audio = formats.filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'));
  // The video's own soundtrack first: YouTube adds AI-dubbed tracks in other languages, often at a
  // marginally higher bitrate, so sorting by bitrate alone picks a dub. yt-dlp marks the original
  // track with language_preference 10 / "original" in format_note; DRC variants are skipped too.
  // Then AAC first when compatibility matters (Opus in MP4 trips up some players), then bitrate.
  const originality = (f) => (f.language_preference ?? 0) + (/original/i.test(f.format_note || '') ? 5 : 0) - (/drc/i.test(f.format_id + (f.format_note || '')) ? 3 : 0);
  const bestAudio = audio.slice().sort((a, b) => originality(b) - originality(a)
    || (mode === 'compatible' ? (codecName(a.acodec) === 'AAC' ? 0 : 1) - (codecName(b.acodec) === 'AAC' ? 0 : 1) : 0)
    || (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))[0];
  const pick = (list) => list.slice().sort((a, b) => (b.fps || 0) - (a.fps || 0) || rankOf(mode, a) - rankOf(mode, b) || (b.tbr || 0) - (a.tbr || 0))[0];
  const muxed = (v) => v.acodec && v.acodec !== 'none';
  const formatFor = (v) => (muxed(v) ? v.format_id : `${v.format_id}+${bestAudio ? bestAudio.format_id : 'ba'}/${v.format_id}+ba/${v.format_id}`);
  const sizeFor = (v) => sizeOf(v) + (muxed(v) ? 0 : sizeOf(bestAudio));
  const detailFor = (v) => [codecName(v.vcodec), muxed(v) ? codecName(v.acodec) : codecName(bestAudio?.acodec)].filter(Boolean).join(' + ');
  const choices = [];
  const heights = [...new Set(video.map((f) => f.height))].sort((a, b) => b - a);
  for (const h of heights) {
    const v = pick(video.filter((f) => f.height === h));
    const first = !choices.length;
    choices.push({ id: first ? 'best' : 'h' + h, best: first, format: formatFor(v), height: h, res: Math.min(v.width || h, h), codec: codecName(v.vcodec),
      label: `${first ? '原画 · ' : ''}${resolutionLabel(v.width, v.height)}${fps(v)}`, detail: detailFor(v), size: sizeFor(v) });
  }
  // When the top resolution only exists as AV1/VP9 (YouTube 4K), offer the best H.264 as well.
  if (choices[0] && choices[0].codec !== 'H.264') {
    const v264 = video.filter((f) => codecName(f.vcodec) === 'H.264').sort((a, b) => b.height - a.height || (b.fps || 0) - (a.fps || 0) || (b.tbr || 0) - (a.tbr || 0))[0];
    if (v264) choices.splice(1, 0, { id: 'h264', format: formatFor(v264), height: v264.height, res: Math.min(v264.width || v264.height, v264.height), codec: 'H.264',
      label: `兼容模式 · ${resolutionLabel(v264.width, v264.height)}`, detail: 'H.264，所有播放器都能播放', size: sizeFor(v264) });
  }
  if (bestAudio) choices.push({ id: 'audio', format: bestAudio.format_id + '/ba/b', audio: true, label: '仅音频 · 原始音轨', detail: codecName(bestAudio.acodec), size: sizeOf(bestAudio) });
  if (!choices.length) choices.push({ id: 'best', format: 'bv*+ba/b', best: true, label: '默认画质', detail: '', size: sizeOf(info) });
  const audioChoice = choices.find((c) => c.audio);
  const list = choices.filter((c) => !c.audio).slice(0, 8);
  return audioChoice ? [...list, audioChoice] : list;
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
    thumbnail: (info.thumbnail || '').replace(/^http:\/\//, 'https://'), choices: buildChoices(info, getSettings().codecMode),
  };
}

// Lists the videos of a playlist / collection / channel page without resolving each one.
async function listEntries(url, platform, limit = 500) {
  const info = await flatPlaylist(url, url, platform, limit, 180000);
  const entries = [];
  const walk = (node) => {
    for (const e of node.entries || []) {
      if (e._type === 'playlist' && e.entries) { walk(e); continue; }
      const link = e.webpage_url || (/^https?:/.test(e.url || '') ? e.url : '') || (e.ie_key === 'Youtube' && e.id ? `https://www.youtube.com/watch?v=${e.id}` : '');
      if (link) entries.push({ url: link, title: e.title || '' });
    }
  };
  walk(info);
  return { title: info.title || '', entries };
}

async function flatPlaylist(url, target, platform, limit, timeout, extra = []) {
  const exe = await ensureYtdlp();
  const { args, env } = await baseArgs(url, platform);
  const flat = args.filter((a) => a !== '--no-playlist');
  return JSON.parse(await run(exe, ['-J', '--flat-playlist', '--yes-playlist', '--playlist-end', String(limit), ...flat, ...extra, target], env, { timeout }));
}

async function searchEntries(keyword, platform, limit = 10) {
  const prefix = platform.id === 'bilibili' ? 'bilisearch' : 'ytsearch';
  const info = await flatPlaylist(platform.login, `${prefix}${limit}:${keyword}`, platform, limit, 12000,
    ['--socket-timeout', '6', '--retries', '0', '--extractor-retries', '0']);
  return (info.entries || []).filter(Boolean);
}

// Download one choice; reports progress as { phase, downloaded, total, speed }.
// Subtitle / cover / danmaku flags from the user's settings (task.extras).
function extraArgs(extras = {}, platformId) {
  const args = [];
  if (extras.cover) args.push('--write-thumbnail', '--convert-thumbnails', 'jpg');
  const langs = [];
  if (extras.subtitle) langs.push('zh-Hans', 'zh-Hant', 'zh', 'zh-CN', 'en');
  if (extras.danmaku && platformId === 'bilibili') langs.push('danmaku');
  if (langs.length) {
    args.push('--write-subs', '--sub-langs', langs.join(','));
    if (extras.subtitle) args.push('--write-auto-subs');
    // Convert timed text to SRT, but leave Bilibili danmaku as its original XML.
    if (extras.subtitle && !(extras.danmaku && platformId === 'bilibili')) args.push('--convert-subs', 'srt');
  }
  return args;
}

async function download(task, onProgress, register) {
  const exe = await ensureYtdlp();
  const { args, env } = await baseArgs(task.url, task.platformRef);
  const streams = new Map();
  let file = '';
  const template = 'download:XJP|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(info.format_id)s';
  const runArgs = [...args, '-f', task.format, '--merge-output-format', 'mp4/mkv', '-N', '8', '--no-mtime', '--windows-filenames', '--continue',
    ...extraArgs(task.extras, task.platformRef && task.platformRef.id),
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

module.exports = { parse, listEntries, searchEntries, download, kill, friendlyError };
