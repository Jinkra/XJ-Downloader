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

// ---------- boot ----------
let platforms = [];
let settings = {};
api.info().then((info) => {
  $('version').textContent = 'v' + info.version; $('aboutVer').textContent = 'v' + info.version;
  platforms = info.platforms;
  $('platforms').innerHTML = platforms.map((p) => `<li data-id="${p.id}">${esc(p.name)}</li>`).join('') + '<li>更多网站…</li>';
});
api.getSettings().then((s) => { settings = s; renderSettings(); });

// ---------- parse ----------
const HOSTS = { douyin: /douyin\.com/, kuaishou: /kuaishou\.com|gifshow\.com|chenzhongtech/, xiaohongshu: /xiaohongshu\.com|xhslink\.com/, bilibili: /bilibili\.com|b23\.tv/, youtube: /youtube\.com|youtu\.be/, x: /(^|\W)(x|twitter)\.com/, tiktok: /tiktok\.com/ };
$('url').addEventListener('input', () => {
  const v = $('url').value;
  document.querySelectorAll('#platforms li[data-id]').forEach((li) => li.classList.toggle('on', HOSTS[li.dataset.id]?.test(v) || false));
});
$('paste').addEventListener('click', async () => {
  const text = (await api.readClipboard()).trim();
  if (!text) { toast('剪贴板里没有文字。'); return; }
  $('url').value = text; $('url').dispatchEvent(new Event('input'));
  $('parseForm').requestSubmit();
});

let current = null;
api.onChallenge((message) => status(message.replace(/请在此窗口/, '请在弹出的窗口中'), ''));
$('parseForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('url').value.trim();
  if (!text) { status('请先粘贴视频链接。', 'error'); $('url').focus(); return; }
  const btn = $('parseBtn');
  btn.disabled = true; btn.classList.add('busy'); btn.querySelector('span').textContent = '解析中';
  status('正在解析，国内平台需要打开页面读取数据，通常需要 3~15 秒…');
  try {
    current = await api.parse(text);
    renderResult(current);
    status('');
  } catch (error) {
    status(clean(error.message), 'error');
  } finally {
    btn.disabled = false; btn.classList.remove('busy'); btn.querySelector('span').textContent = '解析';
  }
});

function renderResult(info) {
  $('result').hidden = false;
  const img = $('rThumb');
  img.hidden = !info.thumbnail;
  img.onerror = () => { img.hidden = true; };
  if (info.thumbnail) img.src = info.thumbnail;
  $('rDuration').textContent = clock(info.duration);
  $('rPlatform').textContent = info.platformName;
  $('rTitle').textContent = info.title;
  $('rTitle').title = info.title;
  $('rAuthor').textContent = info.author ? '@' + info.author : '';
  $('choices').innerHTML = info.choices.map((c, i) => `
    <label class="choice${c.best ? ' best' : ''}">
      <input type="radio" name="choice" value="${esc(c.id)}" ${i === 0 ? 'checked' : ''}>
      <b>${esc(c.label)}</b><span>${esc(c.detail || (c.audio ? '音频' : ''))}</span>${c.size ? `<em>${size(c.size)}</em>` : ''}
    </label>`).join('');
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
    toast('已加入下载列表');
  } catch (error) { toast(clean(error.message)); }
});

// ---------- tasks ----------
const tasks = new Map();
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
function taskHtml(t) {
  const actions = [];
  if (t.status === 'done') actions.push(['open', ICON.play, '打开'], ['reveal', ICON.folder, '在文件夹中显示']);
  if (t.status === 'running' || t.status === 'queued') actions.push(['cancel', ICON.stop, '取消']);
  if (t.status === 'error' || t.status === 'canceled') actions.push(['retry', ICON.retry, '重试']);
  if (t.status !== 'running') actions.push(['remove', ICON.trash, '删除记录（不删除文件）']);
  const indeterminate = t.status === 'running' && (!t.total || t.phase === 'merging' || t.phase === 'preparing');
  const pct = t.total ? Math.min(100, (t.downloaded / t.total) * 100) : 0;
  return `<span class="tthumb">${t.thumbnail ? `<img src="${esc(t.thumbnail.replace(/^http:\/\//, 'https://'))}" alt="" referrerpolicy="no-referrer">` : ''}</span>
    <div class="tmain"><div class="ttitle" title="${esc(t.title)}">${esc(t.title)}</div>
      <div class="tmeta"><span>${esc(t.platformName)}</span><span>${esc(t.label)}</span><span class="state">${esc(phaseText(t))}</span></div>
      <div class="bar${indeterminate ? ' indeterminate' : ''}"><i style="width:${indeterminate ? '' : pct + '%'}"></i></div></div>
    <div class="tactions">${actions.map(([a, svg, title]) => `<button class="icon${a === 'remove' || a === 'cancel' ? ' danger' : ''}" data-act="${a}" title="${title}" aria-label="${title}">${svg}</button>`).join('')}</div>`;
}
function upsert(t) {
  tasks.set(t.taskId, t);
  let li = document.querySelector(`.task[data-id="${t.taskId}"]`);
  if (!li) { li = document.createElement('li'); li.dataset.id = t.taskId; $('taskList').prepend(li); }
  li.className = 'task ' + t.status;
  // Only rebuild what changed so thumbnails do not flicker while progress updates.
  const bar = li.querySelector('.bar i');
  if (bar && li.dataset.status === t.status && t.status === 'running' && li.dataset.phase === t.phase) {
    li.querySelector('.state').textContent = phaseText(t);
    if (t.total) { li.querySelector('.bar').classList.remove('indeterminate'); bar.style.width = Math.min(100, (t.downloaded / t.total) * 100) + '%'; }
  } else li.innerHTML = taskHtml(t);
  li.dataset.status = t.status; li.dataset.phase = t.phase;
  count();
}
function count() {
  const list = [...tasks.values()];
  const active = list.filter((t) => t.status === 'running' || t.status === 'queued').length;
  $('taskCount').textContent = list.length ? (active ? `${active} 个进行中 · 共 ${list.length}` : `共 ${list.length}`) : '';
}
api.tasks().then((list) => list.sort((a, b) => a.createdAt - b.createdAt).forEach(upsert));
api.onTask(upsert);
$('taskList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('.task').dataset.id;
  const t = tasks.get(id);
  try {
    if (btn.dataset.act === 'open') await api.openFile(t.file);
    if (btn.dataset.act === 'reveal') await api.reveal(t.file);
    if (btn.dataset.act === 'cancel') await api.cancel(id);
    if (btn.dataset.act === 'retry') await api.retry(id);
    if (btn.dataset.act === 'remove') { await api.remove(id); tasks.delete(id); btn.closest('.task').remove(); count(); }
  } catch (error) { toast(clean(error.message)); }
});
$('clearDone').addEventListener('click', async () => {
  await api.clearFinished();
  for (const [id, t] of tasks) if (['done', 'error', 'canceled'].includes(t.status)) { tasks.delete(id); document.querySelector(`.task[data-id="${id}"]`)?.remove(); }
  count();
});
$('openFolder').addEventListener('click', () => api.reveal(''));

// ---------- settings ----------
function renderSettings() {
  $('dirLabel').textContent = settings.downloadDir;
  $('concurrency').value = String(settings.concurrency);
  $('subfolder').checked = settings.subfolderByPlatform;
  document.querySelectorAll('input[name=proxy]').forEach((r) => { r.checked = r.value === settings.proxyMode; });
  $('proxyUrl').hidden = settings.proxyMode !== 'custom';
  $('proxyUrl').value = settings.proxyUrl || '';
  $('proxyStatus').textContent = { system: '使用 Windows 系统代理（如 Clash / v2rayN 的系统代理模式）。', none: '不使用代理，海外平台可能无法连接。', custom: '填写代理软件的本地端口。' }[settings.proxyMode];
  $('saveHint').textContent = '保存到 ' + settings.downloadDir;
}
async function save(patch) {
  try { settings = await api.setSettings(patch); renderSettings(); } catch (error) { toast(clean(error.message)); renderSettings(); }
}
function openDrawer() { $('drawer').hidden = false; $('drawerMask').hidden = false; refreshLogins(); refreshEngine(); }
function closeDrawer() { $('drawer').hidden = true; $('drawerMask').hidden = true; }
$('openSettings').addEventListener('click', openDrawer);
$('closeSettings').addEventListener('click', closeDrawer);
$('drawerMask').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('drawer').hidden) closeDrawer(); });
$('chooseDir').addEventListener('click', async () => { settings = await api.chooseDir(); renderSettings(); });
$('concurrency').addEventListener('change', () => save({ concurrency: Number($('concurrency').value) }));
$('subfolder').addEventListener('change', () => save({ subfolderByPlatform: $('subfolder').checked }));
document.querySelectorAll('input[name=proxy]').forEach((r) => r.addEventListener('change', () => save({ proxyMode: r.value })));
$('proxyUrl').addEventListener('change', () => save({ proxyUrl: $('proxyUrl').value }));

async function refreshLogins() {
  const state = await api.loginStatus();
  $('logins').innerHTML = platforms.map((p) => `<li class="${state[p.id] ? 'on' : ''}"><i class="dot"></i><b>${esc(p.name)}</b>
    <span class="state">${state[p.id] ? '已登录' : '未登录'}</span>
    ${state[p.id] ? `<button class="secondary" data-logout="${p.id}">退出</button>` : ''}
    <button class="secondary" data-login="${p.id}">${state[p.id] ? '重新登录' : '登录'}</button></li>`).join('');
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
}
$('updateEngine').addEventListener('click', async () => {
  const b = $('updateEngine');
  b.disabled = true; $('engineStatus').textContent = '正在从 GitHub 检查更新…';
  try { $('engineStatus').textContent = await api.updateEngine(); refreshEngine(); }
  catch (error) { $('engineStatus').textContent = clean(error.message); }
  b.disabled = false;
});

// Broken cover images (hotlink-protected CDNs) fall back to the placeholder background.
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.hidden = true; }, true);
$('url').focus();
