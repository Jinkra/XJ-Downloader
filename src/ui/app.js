const api = window.xj;
const $ = (id) => document.getElementById(id);
const clean = (m) => String(m || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7Z"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  retry: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
};
// Official platform icons (src/ui/brand/platforms); other sites get a neutral globe badge.
const ICONS = new Set(['douyin', 'kuaishou', 'xiaohongshu', 'bilibili', 'youtube', 'x', 'tiktok']);
const mark = (id) => (ICONS.has(id) ? `<img class="mark" src="brand/platforms/${id}.png" alt="">`
  : '<i class="mark m-other"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg></i>');

function size(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; }
  return `${n >= 100 || i === 0 ? n.toFixed(0) : n.toFixed(1)} ${u[i]}`;
}
function clock(s) {
  s = Math.round(s || 0); if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0');
}
let toastTimer;
function toast(text) {
  $('toast').textContent = text; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3800);
}
function status(text, kind = '') { $('parseStatus').textContent = text; $('parseStatus').className = 'status ' + kind; }

// ---------- navigation ----------
function go(view) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.dataset.view !== view; });
  document.querySelector('.main').scrollTop = 0;
  if (view === 'accounts') refreshLogins();
  if (view === 'settings') refreshEngine();
  if (view === 'home') $('url').focus();
}
document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
document.addEventListener('click', (e) => { const t = e.target.closest('[data-go]'); if (t) go(t.dataset.go); });

// ---------- boot ----------
let platforms = [];
let settings = {};
api.info().then((info) => {
  $('version').textContent = 'v' + info.version; $('aboutVer').textContent = 'v' + info.version; $('appVer').textContent = 'v' + info.version;
  platforms = info.platforms;
  $('platforms').innerHTML = platforms.map((p) => `<li data-id="${p.id}">${mark(p.id)}<div><b>${esc(p.name)}</b><span>${esc(FEATURE[p.id] || '')}</span></div></li>`).join('')
    + `<li class="more">${mark('other')}<div><b>更多网站</b><span>微博、AcFun、Vimeo…</span></div></li>`;
});
api.getSettings().then((s) => { settings = s; renderSettings(); });

// ---------- parse ----------
const FEATURE = { douyin: '无水印 · 最高码率', kuaishou: '多码率清单取最高', xiaohongshu: '作者上传的原始文件', bilibili: '1080P，登录后更高', youtube: '4K / 8K / HDR', x: '原画视频', tiktok: '无水印原画' };
// Same host table as the main process, used only to label the link while typing.
const HOSTS = { douyin: ['douyin.com', 'iesdouyin.com'], kuaishou: ['kuaishou.com', 'gifshow.com', 'chenzhongtech.com', 'kwai.com'], xiaohongshu: ['xiaohongshu.com', 'xhslink.com'],
  bilibili: ['bilibili.com', 'b23.tv', 'bili2233.cn'], youtube: ['youtube.com', 'youtu.be'], x: ['x.com', 'twitter.com'], tiktok: ['tiktok.com'] };
function findLink(text) {
  const m = String(text).match(/https?:\/\/[^\s"'<>，。！？、；：【】（）《》]+/i) || String(text).match(/\b((?:[\w-]+\.)+(?:com|cn|tv|be)\/[^\s"'<>，。]+)/i);
  if (!m) return null;
  let host;
  try { host = new URL(m[0].startsWith('http') ? m[0] : 'https://' + m[0]).hostname.toLowerCase(); } catch { return null; }
  const id = Object.keys(HOSTS).find((k) => HOSTS[k].some((h) => host === h || host.endsWith('.' + h)));
  return { url: m[0], id: id || 'other', name: id ? platforms.find((p) => p.id === id)?.name || id : '其他网站' };
}
let lastParsed = '';
let autoTimer;
function detect({ auto } = {}) {
  const text = $('url').value.trim();
  const link = text && findLink(text);
  const pill = $('detected');
  document.querySelectorAll('#platforms li[data-id]').forEach((li) => li.classList.toggle('on', link?.id === li.dataset.id));
  if (!text) { pill.hidden = true; return; }
  pill.hidden = false;
  if (!link) { pill.className = 'detected warn'; pill.textContent = '未找到链接'; return; }
  pill.className = 'detected ok';
  pill.innerHTML = mark(link.id) + esc(link.name);
  // A complete link starts parsing by itself; typing waits until the user pauses.
  clearTimeout(autoTimer);
  if (link.url !== lastParsed && !$('parseBtn').disabled) autoTimer = setTimeout(() => $('parseForm').requestSubmit(), auto ? 0 : 900);
}
$('url').addEventListener('input', () => detect());
$('url').addEventListener('paste', () => setTimeout(() => detect({ auto: true })));
$('paste').addEventListener('click', async () => {
  const text = (await api.readClipboard()).trim();
  if (!text) { toast('剪贴板里没有文字。'); return; }
  $('url').value = text;
  detect({ auto: true });
  if (!findLink(text)) toast('剪贴板里没有找到视频链接。');
});

let current = null;
api.onChallenge((message) => { $('parsingText').textContent = message.replace(/请在此窗口/, '请在弹出的窗口中'); });
$('parseForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('url').value.trim();
  if (!text) { status('请先粘贴视频链接。', 'error'); $('url').focus(); return; }
  clearTimeout(autoTimer);
  lastParsed = findLink(text)?.url || text;
  const btn = $('parseBtn');
  btn.disabled = true; btn.classList.add('busy'); btn.querySelector('span').textContent = '解析中';
  status('');
  $('parsingText').textContent = '国内平台需要打开页面读取数据，通常 3~15 秒';
  $('parsing').hidden = false; $('result').hidden = true;
  try {
    current = await api.parse(text);
    renderResult(current);
  } catch (error) {
    status(clean(error.message), 'error');
  } finally {
    $('parsing').hidden = true;
    btn.disabled = false; btn.classList.remove('busy'); btn.querySelector('span').textContent = '解析';
  }
});

function renderResult(info) {
  $('result').hidden = false;
  const img = $('rThumb');
  img.hidden = !info.thumbnail;
  img.onerror = () => { img.hidden = true; };
  if (info.thumbnail) img.src = info.thumbnail.replace(/^http:\/\//, 'https://');
  $('rDuration').textContent = clock(info.duration);
  $('rPlatform').innerHTML = mark(info.platform) + esc(info.platformName);
  $('rTitle').textContent = info.title;
  $('rTitle').title = info.title;
  $('rAuthor').textContent = info.author ? '@' + info.author : '';
  $('choices').innerHTML = info.choices.map((c, i) => `
    <label class="choice${c.best ? ' best' : ''}">
      <input type="radio" name="choice" value="${esc(c.id)}" ${i === 0 ? 'checked' : ''}>
      <b>${esc(c.label)}</b><span>${esc(c.detail || (c.audio ? '音频' : ''))}</span>${c.size ? `<em>${size(c.size)}</em>` : ''}
    </label>`).join('');
  $('qualityHint').hidden = !info.hint;
  $('qualityHint').querySelector('span').textContent = info.hint || '';
  $('saveHint').textContent = '保存到 ' + (settings.downloadDir || '');
  updateDownloadLabel();
  $('result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function updateDownloadLabel() {
  const id = document.querySelector('input[name=choice]:checked')?.value;
  const c = current?.choices.find((x) => x.id === id);
  $('downloadBtn').querySelector('span').textContent = c?.images ? '下载图片' : c?.audio ? '下载音频' : c?.best ? '下载原画' : '下载';
}
$('choices').addEventListener('change', updateDownloadLabel);
$('downloadBtn').addEventListener('click', async () => {
  if (!current) return;
  const choiceId = document.querySelector('input[name=choice]:checked')?.value;
  try {
    await api.download(current.parseId, choiceId);
    toast('已交给小金，正在下载～');
  } catch (error) { toast(clean(error.message)); }
});

// ---------- tasks ----------
const tasks = new Map();
let filter = 'all';
const ACTIVE = (t) => t.status === 'running' || t.status === 'queued';
function phaseText(t) {
  if (t.status === 'queued') return '排队中';
  if (t.status === 'done') return '已完成';
  if (t.status === 'canceled') return '已取消';
  if (t.status === 'error') return '失败：' + t.error;
  if (t.phase === 'preparing') return '准备中…';
  if (t.phase === 'merging') return '正在无损合并音视频…';
  const pct = t.total ? Math.min(100, (t.downloaded / t.total) * 100).toFixed(1) + '%' : '';
  const sp = t.speed ? size(t.speed) + '/s' : '';
  const eta = t.speed && t.total > t.downloaded ? '剩余 ' + clock((t.total - t.downloaded) / t.speed) : '';
  return ['下载中', pct, t.total ? `${size(t.downloaded)} / ${size(t.total)}` : size(t.downloaded), sp, eta].filter(Boolean).join(' · ');
}
// Free Microsoft Store codec extensions for files the built-in Windows player cannot open.
const CODEC_HELP = {
  AV1: ['AV1', 'https://apps.microsoft.com/detail/9mvzqvxjbq9v'],
  VP9: ['VP9', 'https://apps.microsoft.com/detail/9n4d0msmp0pt'],
  'H.265': ['HEVC', 'https://apps.microsoft.com/detail/9n4wgh0z6vhq'],
};
function taskHtml(t) {
  const actions = [];
  if (t.status === 'done') actions.push(['open', ICON.play, '打开'], ['reveal', ICON.folder, '在文件夹中显示']);
  if (ACTIVE(t)) actions.push(['cancel', ICON.stop, '取消']);
  if (t.status === 'error' || t.status === 'canceled') actions.push(['retry', ICON.retry, '重试']);
  if (t.status !== 'running') actions.push(['remove', ICON.trash, '删除记录（不删除文件）']);
  const indeterminate = t.status === 'running' && (!t.total || t.phase === 'merging' || t.phase === 'preparing');
  const pct = t.total ? Math.min(100, (t.downloaded / t.total) * 100) : 0;
  const thumb = t.thumbnail ? `<img src="${esc(t.thumbnail.replace(/^http:\/\//, 'https://'))}" alt="" referrerpolicy="no-referrer">` : '';
  return `<span class="tthumb">${thumb}${mark(t.platform)}</span>
    <div class="tmain"><div class="ttitle" title="${esc(t.title)}">${esc(t.title)}</div>
      <div class="tmeta"><span>${esc(t.platformName)}</span><span>${esc(t.label)}${t.codec ? ' · ' + esc(t.codec) : ''}</span><span class="state">${esc(phaseText(t))}</span>${
        t.status === 'done' && CODEC_HELP[t.codec] ? `<button class="codec-help" data-help="${esc(t.codec)}" title="Windows 自带播放器需要免费的 ${CODEC_HELP[t.codec][0]} 视频扩展">播放不了？</button>` : ''}</div>
      <div class="bar${indeterminate ? ' indeterminate' : ''}"><i style="width:${indeterminate ? '' : pct + '%'}"></i></div></div>
    <div class="tactions">${actions.map(([a, svg, title]) => `<button class="icon${a === 'remove' || a === 'cancel' ? ' danger' : ''}" data-act="${a}" title="${title}" aria-label="${title}">${svg}</button>`).join('')}</div>`;
}
// Update one row in place so thumbnails do not flicker while progress ticks.
function paint(li, t) {
  li.className = 'task ' + t.status;
  const bar = li.querySelector('.bar i');
  if (bar && li.dataset.status === t.status && t.status === 'running' && li.dataset.phase === t.phase) {
    li.querySelector('.state').textContent = phaseText(t);
    if (t.total) { li.querySelector('.bar').classList.remove('indeterminate'); bar.style.width = Math.min(100, (t.downloaded / t.total) * 100) + '%'; }
  } else li.innerHTML = taskHtml(t);
  li.dataset.status = t.status; li.dataset.phase = t.phase;
}
function sync(container, list) {
  const existing = new Map([...container.children].map((li) => [li.dataset.id, li]));
  list.forEach((t, i) => {
    let li = existing.get(t.taskId);
    if (!li) { li = document.createElement('li'); li.dataset.id = t.taskId; }
    existing.delete(t.taskId);
    paint(li, t);
    if (container.children[i] !== li) container.insertBefore(li, container.children[i] || null);
  });
  existing.forEach((li) => li.remove());
}
const MATCH = { all: () => true, active: ACTIVE, done: (t) => t.status === 'done', error: (t) => t.status === 'error' || t.status === 'canceled' };
let frame = 0;
function render() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const list = [...tasks.values()].sort((a, b) => b.createdAt - a.createdAt);
    sync($('recentList'), list.slice(0, 4));
    sync($('taskList'), list.filter(MATCH[filter]));
    const active = list.filter(ACTIVE);
    $('taskCount').textContent = list.length ? `共 ${list.length} 个任务${active.length ? `，${active.length} 个进行中` : ''}` : '还没有任务';
    $('navBadge').hidden = !active.length; $('navBadge').textContent = active.length;
    activity(active);
  });
}
// Sidebar activity strip: only visible while something is downloading.
function activity(active) {
  const running = active.filter((t) => t.status === 'running');
  $('activity').hidden = !active.length;
  if (!active.length) return;
  const speed = running.reduce((sum, t) => sum + (t.speed || 0), 0);
  const done = running.reduce((sum, t) => sum + (t.downloaded || 0), 0);
  const total = running.reduce((sum, t) => sum + (t.total || 0), 0);
  $('activityTitle').textContent = running.length ? `${active.length} 个任务下载中` : `${active.length} 个任务排队中`;
  $('activitySpeed').textContent = speed ? size(speed) + '/s' : '';
  $('activityBar').style.width = total ? Math.min(100, (done / total) * 100) + '%' : '8%';
}
api.tasks().then((list) => { list.forEach((t) => tasks.set(t.taskId, t)); render(); });
api.onTask((t) => { tasks.set(t.taskId, t); render(); });
document.querySelectorAll('input[name=tf]').forEach((r) => r.addEventListener('change', () => { filter = r.value; render(); }));

document.addEventListener('click', async (e) => {
  const help = e.target.closest('.codec-help');
  if (help) { api.openExternal(CODEC_HELP[help.dataset.help][1]); toast(`已打开微软商店：安装免费的 ${CODEC_HELP[help.dataset.help][0]} 视频扩展后即可播放。也可以用 PotPlayer、VLC 等播放器直接打开。`); return; }
  const btn = e.target.closest('.task button[data-act]');
  if (!btn) return;
  const id = btn.closest('.task').dataset.id;
  const t = tasks.get(id);
  try {
    if (btn.dataset.act === 'open') await api.openFile(t.file);
    if (btn.dataset.act === 'reveal') await api.reveal(t.file);
    if (btn.dataset.act === 'cancel') await api.cancel(id);
    if (btn.dataset.act === 'retry') await api.retry(id);
    if (btn.dataset.act === 'remove') { await api.remove(id); tasks.delete(id); render(); }
  } catch (error) { toast(clean(error.message)); }
});
$('clearDone').addEventListener('click', async () => {
  await api.clearFinished();
  for (const [id, t] of tasks) if (!ACTIVE(t)) tasks.delete(id);
  render();
});
$('openFolder').addEventListener('click', () => api.reveal(''));

// ---------- settings ----------
function renderSettings() {
  $('dirLabel').textContent = settings.downloadDir;
  $('concurrency').value = String(settings.concurrency);
  $('subfolder').checked = settings.subfolderByPlatform;
  $('autoUpdate').checked = settings.autoCheckUpdate !== false;
  $('compatCodec').checked = settings.codecMode !== 'efficient';
  document.querySelectorAll('input[name=proxy]').forEach((r) => { r.checked = r.value === settings.proxyMode; });
  $('proxyUrl').hidden = settings.proxyMode !== 'custom';
  $('proxyUrl').value = settings.proxyUrl || '';
  $('proxyStatus').textContent = { system: '使用 Windows 系统代理（如 Clash / v2rayN 的系统代理模式）。', none: '不使用代理，海外平台可能无法连接。', custom: '填写代理软件的本地端口。' }[settings.proxyMode];
  $('saveHint').textContent = '保存到 ' + settings.downloadDir;
  $('sideDir').textContent = settings.downloadDir;
  $('openFolder').title = '打开 ' + settings.downloadDir;
}
async function save(patch) {
  try { settings = await api.setSettings(patch); renderSettings(); } catch (error) { toast(clean(error.message)); renderSettings(); }
}
$('chooseDir').addEventListener('click', async () => { settings = await api.chooseDir(); renderSettings(); });
$('concurrency').addEventListener('change', () => save({ concurrency: Number($('concurrency').value) }));
$('subfolder').addEventListener('change', () => save({ subfolderByPlatform: $('subfolder').checked }));
$('autoUpdate').addEventListener('change', () => save({ autoCheckUpdate: $('autoUpdate').checked }));
$('compatCodec').addEventListener('change', () => save({ codecMode: $('compatCodec').checked ? 'compatible' : 'efficient' }));
document.querySelectorAll('input[name=proxy]').forEach((r) => r.addEventListener('change', () => save({ proxyMode: r.value })));
$('proxyUrl').addEventListener('change', () => save({ proxyUrl: $('proxyUrl').value }));

const LOGIN_HINT = { bilibili: '解锁高码率与大会员画质', youtube: '受限视频、确认非机器人', x: '敏感内容、受保护账号', tiktok: '受限视频', douyin: '减少验证弹窗', kuaishou: '减少滑块验证', xiaohongshu: '网页版需要登录才能解析' };
async function refreshLogins() {
  const state = await api.loginStatus();
  $('logins').innerHTML = platforms.map((p) => `<li class="${state[p.id] ? 'on' : ''}">${mark(p.id)}
    <div class="who"><b>${esc(p.name)}</b><span>${state[p.id] ? '已登录' : esc(LOGIN_HINT[p.id] || '未登录')}</span></div>
    <div class="btns">${state[p.id] ? `<button class="secondary" data-logout="${p.id}">退出</button>` : ''}
    <button class="secondary${state[p.id] ? '' : ' solid'}" data-login="${p.id}">${state[p.id] ? '重新登录' : '登录'}</button></div></li>`).join('');
}
$('logins').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  b.disabled = true;
  try {
    if (b.dataset.login) { toast('在弹出的窗口中完成登录，然后关闭该窗口。'); await api.login(b.dataset.login); }
    if (b.dataset.logout) await api.logout(b.dataset.logout);
  } catch (error) { toast(clean(error.message)); }
  refreshLogins();
});
async function refreshEngine() {
  const e = await api.engineInfo();
  $('engineVer').textContent = `${e.ytdlp} · FFmpeg ${e.ffmpeg ? '已就绪' : '缺失'} · JS 运行时 ${e.runtime}`;
  showEngineStatus(await api.engineStatus());
}
function showEngineStatus(st) {
  if (st && st.message) { $('engineStatus').textContent = st.message; $('engineStatus').className = 'small ' + (st.state === 'error' ? 'bad' : 'muted'); }
  if (st && (st.state === 'updated' || st.state === 'latest')) api.engineInfo().then((e) => { $('engineVer').textContent = `${e.ytdlp} · FFmpeg ${e.ffmpeg ? '已就绪' : '缺失'} · JS 运行时 ${e.runtime}`; });
}
api.onEngineStatus(showEngineStatus);
$('updateEngine').addEventListener('click', async () => {
  const b = $('updateEngine');
  b.disabled = true;
  try { showEngineStatus(await api.updateEngine()); } catch (error) { $('engineStatus').textContent = clean(error.message); }
  b.disabled = false;
});

// ---------- app update (the user decides) ----------
let pendingUpdate = null;
function showUpdate(u) {
  pendingUpdate = u;
  $('updTitle').textContent = `发现新版本 v${u.version}`;
  $('updMeta').textContent = `当前 v${u.current}${u.size ? ' · 安装包 ' + size(u.size) : ''}${u.installable ? '' : ' · 将打开发布页手动下载'}`;
  $('updNotes').textContent = u.notes || '';
  $('updProgress').hidden = true;
  $('updGo').disabled = $('updLater').disabled = false;
  $('updGo').textContent = u.installable ? '下载并安装' : '前往下载';
  $('updateMask').hidden = false;
  $('appUpdateStatus').textContent = `发现新版本 v${u.version}`;
}
api.onUpdate(showUpdate);
$('updLater').addEventListener('click', () => { $('updateMask').hidden = true; });
$('updGo').addEventListener('click', async () => {
  const running = [...tasks.values()].some(ACTIVE);
  if (running && !confirm('还有任务正在下载，安装更新会中断它们。继续吗？')) return;
  $('updGo').disabled = $('updLater').disabled = true;
  $('updProgress').hidden = false; $('updText').textContent = '正在准备…'; $('updBar').style.width = '3%';
  try { await api.installUpdate(); }
  catch (error) { $('updText').textContent = clean(error.message); $('updGo').disabled = $('updLater').disabled = false; }
});
api.onUpdateProgress((p) => {
  const pct = p.total ? Math.min(100, (p.received / p.total) * 100) : 0;
  $('updBar').style.width = Math.max(3, pct) + '%';
  $('updText').textContent = {
    probe: '正在对各线路测速…',
    switch: `线路不稳定，切换到 ${p.line}…`,
    download: `通过 ${p.line} 下载 ${pct.toFixed(0)}% · ${size(p.speed)}/s`,
    install: '下载完成并通过校验，即将关闭并安装更新…',
  }[p.stage] || '';
});
$('checkApp').addEventListener('click', async () => {
  const b = $('checkApp');
  b.disabled = true; $('appUpdateStatus').textContent = '正在通过多条线路检查更新…';
  try {
    const u = await api.checkUpdate();
    if (u) showUpdate(u); else $('appUpdateStatus').textContent = '已是最新版本';
  } catch (error) { $('appUpdateStatus').textContent = clean(error.message); }
  b.disabled = false;
});

// Broken cover images (hotlink-protected CDNs) fall back to the placeholder background.
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG' && e.target.closest('.thumb, .tthumb')) e.target.hidden = true; }, true);
$('url').focus();
