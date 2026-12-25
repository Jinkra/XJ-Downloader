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
const ICONS = new Set(['douyin', 'kuaishou', 'xiaohongshu', 'bilibili', 'youtube', 'x', 'tiktok', 'netease', 'qq', 'kugou', 'kuwo', 'migu', 'musicdl']);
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
function setStatus(id, text, kind = '') {
  $(id).textContent = text; $(id).className = 'status ' + kind;
  // 引擎导致的失败：附上跳转到「更新与诊断 → 引擎状态」的按钮
  if (kind === 'error' && /解析引擎可能需要更新|音乐引擎|MusicDL/.test(text)) {
    $(id).insertAdjacentHTML('beforeend', ' <button class="link" type="button" data-spot="engineGroup" data-spot-tip="点击对应引擎的「更新」按钮，更新后重新解析">去更新引擎 →</button>');
  }
}
const status = (text, kind) => setStatus('parseStatus', text, kind);

// ---------- navigation ----------
let musicWorkspace = false;
function go(view) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.dataset.view !== view; });
  document.querySelector('.main').scrollTop = 0;
  if (view === 'accounts') refreshLogins();
  if (view.startsWith('music') || view === 'audioClip') musicWorkspace = true;
  else if (['home', 'videoSearch', 'batch', 'tasks', 'videoClip'].includes(view)) musicWorkspace = false;
  renderWorkspaceFolder();
  if (view === 'settings' && !$('settingsUpdates').hidden) refreshEngine();
  if (view === 'home') $('url').focus();
  if (view === 'videoSearch' || view === 'musicSearch') $(view + 'Query').focus();
}
document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
document.addEventListener('click', (e) => { const t = e.target.closest('[data-go]'); if (t) go(t.dataset.go); });

// ---------- boot ----------
let platforms = [];
let musicPlatforms = [];
let settings = {};
api.info().then((info) => {
  $('version').textContent = 'v' + info.version; $('aboutVer').textContent = 'v' + info.version; $('appVer').textContent = 'v' + info.version;
  platforms = info.platforms;
  musicPlatforms = info.musicPlatforms || [];
  $('musicPlatformCards').insertAdjacentHTML('afterbegin', musicPlatforms.map((platform) => `
    <li>${mark(platform.id)}<div><b>${esc(platform.name)}</b><span>${esc(MUSIC_FEATURE[platform.id] || '')}</span></div></li>`).join(''));
  $('musicSearchPlatformDefault').innerHTML = '<option value="all">全网</option>'
    + musicPlatforms.map((platform) => `<option value="${esc(platform.id)}">${esc(platform.name)}</option>`).join('');
  renderMusicSources();
  applyMusicSearchDefault();
  $('platforms').innerHTML = platforms.map((p) => `<li data-id="${p.id}">${mark(p.id)}<div><b>${esc(p.name)}</b><span>${esc(FEATURE[p.id] || '')}</span></div></li>`).join('')
    + `<li class="more">${mark('other')}<div><b>更多网站</b><span>微博、AcFun、Vimeo…</span></div></li>`;
});
api.getSettings().then((s) => { settings = s; renderSettings(); applyMusicSearchDefault(); });

// ---------- parse ----------
const FEATURE = { douyin: '无水印 · 最高码率', kuaishou: '多码率清单取最高', xiaohongshu: '作者上传的原始文件', bilibili: '1080P，登录后更高', youtube: '4K / 8K / HDR', x: '原画视频', tiktok: '无水印原画' };
const MUSIC_FEATURE = { netease: '歌曲 · 歌单 · 专辑', qq: '歌曲 · 分享短链', kugou: '歌曲 · 歌词', kuwo: '歌曲 · 歌单', migu: '歌曲 · 无损音源' };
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
  clearTimeout(autoTimer);
  document.querySelectorAll('#platforms li[data-id]').forEach((li) => li.classList.toggle('on', link?.id === li.dataset.id));
  if (!text) { pill.hidden = true; return; }
  pill.hidden = false;
  if (!link) { pill.className = 'detected warn'; pill.textContent = '未找到链接'; return; }
  pill.className = 'detected ok';
  pill.innerHTML = mark(link.id) + esc(link.name);
  // A complete link starts parsing by itself; typing waits until the user pauses.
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
  const link = findLink(text);
  if (!link) { status('请粘贴视频链接或包含链接的分享文字。', 'error'); $('url').focus(); return; }
  clearTimeout(autoTimer);
  const btn = $('parseBtn');
  if (btn.disabled) return;
  lastParsed = link.url;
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

let videoItems = [];
$('videoSearchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = $('videoSearchQuery').value.trim();
  const button = $('videoSearchGo');
  if (button.disabled) return;
  if (!query) { setStatus('videoSearchStatus', '请输入视频关键词。', 'error'); return; }
  button.disabled = true;
  button.classList.add('busy');
  renderVideoSearch([]);
  setStatus('videoSearchStatus', '正在搜索视频…');
  try {
    const { items, unavailable } = await api.videoSearch(query);
    renderVideoSearch(items);
    const partial = unavailable.length ? `${unavailable.join('、')} 暂未响应。` : '';
    setStatus('videoSearchStatus', [items.length ? '' : '没有找到相关视频。', partial].filter(Boolean).join(' '));
  } catch (error) { setStatus('videoSearchStatus', clean(error.message), 'error'); }
  finally { button.disabled = false; button.classList.remove('busy'); }
});

function renderVideoSearch(items) {
  videoItems = items;
  $('videoResults').hidden = !items.length;
  $('videoResultsTitle').textContent = `搜索结果 · ${items.length} 条`;
  $('videoList').innerHTML = items.map((video, index) => `
    <li class="song video-search-row">
      <span class="video-placeholder">${mark(video.platform)}${video.thumbnail ? `<img class="cover searchable-thumb" loading="lazy" src="${esc(video.thumbnail)}" alt="" referrerpolicy="no-referrer">` : ''}</span>
      <div class="info"><b title="${esc(video.title)}">${esc(video.title)}</b><span>${esc([video.platformName, video.author].filter(Boolean).join(' · '))}</span></div>
      <span class="dur">${clock(video.duration)}</span>
      <div class="acts"><button class="secondary" type="button" data-video-preview="${index}">试看</button><button class="secondary" type="button" data-video-view="${index}">查看</button><button class="secondary solid" type="button" data-video-download="${index}">下载</button></div>
    </li>`).join('');
}

$('videoList').addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const video = videoItems[button.dataset.videoView ?? button.dataset.videoDownload ?? button.dataset.videoPreview];
  if (!video) return;
  try {
    if (button.hasAttribute('data-video-preview')) { await api.videoPreview(video.url); return; }
    if (button.hasAttribute('data-video-view')) { await api.openExternal(video.url); return; }
    button.disabled = true; button.textContent = '解析中…';
    const info = await api.parse(video.url);
    const choice = info.choices.find((option) => option.best) || info.choices[0];
    await api.download(info.parseId, choice.id);
    toast('已加入视频下载');
  } catch (error) { toast(clean(error.message)); }
  finally {
    if (button.hasAttribute('data-video-download')) { button.disabled = false; button.textContent = '下载'; }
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

// ---------- music workspace ----------
const MUSIC_LINK = /(music\.163\.com|163cn\.tv|y\.qq\.com|c6\.y\.qq\.com|kugou\.com|kuwo\.cn|migu\.cn)/i;
function renderMusicSources() {
  $('musicSources').innerHTML = [{ id: 'all', name: '全网' }, ...musicPlatforms, { id: 'musicdl', name: 'MusicDL' }].map((p) => `<label><input type="radio" name="msrc" value="${p.id}" ${p.id === 'all' ? 'checked' : ''}><span>${p.id === 'all' ? '' : mark(p.id)}${esc(p.name)}</span></label>`).join('');
}
// 推荐：只在可免费下载（已成功解析）的版本里选，歌名、歌手最接近原曲优先，其次时长最接近
function pickRecommended(original, matches) {
  const norm = (text) => String(text || '').toLowerCase().replace(/[\s()（）\[\]【】《》·\-_'"]/g, '');
  const closeness = (a, b) => { a = norm(a); b = norm(b); return a === b ? 2 : a && b && (a.includes(b) || b.includes(a)) ? 1 : 0; };
  let best = null, bestScore = null;
  for (const song of matches) {
    if (!song.free) continue;
    const score = [closeness(song.title, original?.title) + closeness(song.artist, original?.artist),
      -Math.abs((song.duration || 0) - (original?.duration || 0))];
    if (!bestScore || score[0] > bestScore[0] || (score[0] === bestScore[0] && score[1] > bestScore[1])) { best = song; bestScore = score; }
  }
  return best?.key;
}
const ALT_PREVIEW = 6;
// 换源版本超过 ALT_PREVIEW 个时，用固定大小的弹窗展示全部，列表在弹窗内部滚动
function showAllAlternatives(original, rowsHtml) {
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = `<section class="modal alts-modal" role="dialog" aria-modal="true">
    <header><h3>全部版本${original ? ' · ' + esc(original.title) : ''}</h3><button class="secondary" type="button" data-close>关闭</button></header>
    <ul class="song-list">${rowsHtml}</ul></section>`;
  const observer = createFreeSourceObserver(mask.querySelector('.song-list'));
  const close = () => {
    for (const row of mask.querySelectorAll('[data-member]')) freeChecks.delete(row);
    observer.disconnect(); mask.remove(); document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  mask.addEventListener('click', (e) => {
    if (e.target === mask || e.target.closest('[data-close]')) { close(); return; }
    const dl = e.target.closest('[data-dl]');
    if (dl) downloadSongs([dl.dataset.dl]);
  });
  document.addEventListener('keydown', onKey);
  document.body.append(mask);
  mask.querySelectorAll('[data-member]').forEach((row) => observer.observe(row));
}
function songRow(s, { alt = false, showSource = false, recommended = false } = {}) {
  const listen = `<button class="secondary" type="button" data-preview="${esc(s.key)}" title="在线试听">试听</button>`;
  const meta = [alt || showSource ? s.platformName : '', s.artist, s.album].filter(Boolean).join(' · ');
  const badge = (recommended ? '<i class="tag rec">推荐</i>' : '') + (s.free ? '<i class="tag free">已成功解析</i>' : '<i class="tag vip">需会员</i>');
  const src = alt ? `${mark(s.platform)}` : `<input type="checkbox" class="pick" data-key="${esc(s.key)}">`;
  return `<li class="song${s.free ? '' : ' locked'}" data-key="${esc(s.key)}"${!s.free && s.duration >= 60 ? ' data-member' : ''}>${src}
    ${alt ? '' : `<img class="cover" loading="lazy" src="${esc(s.cover || '')}" alt="" referrerpolicy="no-referrer">`}
    <div class="info"><b class="song-title" title="${esc(s.title)}"><span class="song-title-text">${esc(s.title)}</span>${badge}</b><span>${esc(meta)}</span></div>
    <span class="dur">${clock(s.duration)}</span>
    <div class="acts">${showSource && s.link ? `<button class="secondary" type="button" data-music-view="${esc(s.link.replace(/^http:\/\//i, 'https://'))}">查看</button>` : ''}${!s.free && !alt ? `<button class="secondary" data-alt="${esc(s.key)}" title="在其他平台找同一首歌">换源</button>` : ''}
      ${listen}<button class="secondary${s.free ? ' solid' : ''}" data-dl="${esc(s.key)}">下载</button></div></li>`;
}

const freeChecks = new Set();
let checkingFreeSources = 0;
// 滚动容器不同（主页面 / 全部版本弹窗）各用一个观察器，检测逻辑共用
function createFreeSourceObserver(root) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      entry.target.freeObserver = observer;
      if (entry.isIntersecting) freeChecks.add(entry.target);
      else freeChecks.delete(entry.target);
    }
    checkVisibleFreeSources();
  }, { root });
  return observer;
}
const freeSourceObserver = createFreeSourceObserver(document.querySelector('.main'));

function checkVisibleFreeSources() {
  for (const row of freeChecks) {
    if (checkingFreeSources >= 2) break;
    freeChecks.delete(row);
    if (!row.isConnected || !row.getClientRects().length) continue;
    (row.freeObserver || freeSourceObserver).unobserve(row);
    checkingFreeSources++;
    api.musicFreeSource(row.dataset.key).then((source) => {
      if (!source || !row.isConnected) return;
      row.dataset.freeSource = 'true';
      row.classList.remove('locked');
      const badge = document.createElement('i');
      badge.textContent = '已成功解析';
      badge.className = 'tag free';
      badge.title = `可从${source.platformName}免费下载`;
      row.querySelector('.tag.vip').after(badge);
      row.querySelector('[data-dl]').classList.add('solid');
      const pick = row.querySelector('.pick');
      const selectAll = row.closest('section')?.querySelector('.check-all input');
      if (pick && selectAll?.checked) {
        pick.checked = true;
        pick.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }).catch(() => {}).finally(() => { checkingFreeSources--; checkVisibleFreeSources(); });
  }
}

function unobserveMusicRows(element) {
  for (const row of element.querySelectorAll('[data-member]')) {
    freeChecks.delete(row);
    freeSourceObserver.unobserve(row);
  }
}

function bindMusicPage(prefix, { linksOnly = false } = {}) {
  const control = (suffix) => $(prefix + suffix);
  const state = { query: '', page: 1, items: [] };
  const list = control('List'), submit = control('Go'), more = control('More');
  const report = (text, kind) => setStatus(prefix + 'Status', text, kind);
  const updatePicked = () => {
    const n = list.querySelectorAll('.pick:checked').length;
    const button = control('DownloadSel');
    button.disabled = !n; button.querySelector('span').textContent = n ? `下载所选（${n}）` : '下载所选';
  };
  async function load(append = false) {
    if (submit.disabled) return;
    const page = append ? state.page + 1 : 1;
    const sourceOptions = linksOnly ? [] : document.querySelectorAll('#musicSources input');
    const platform = Array.from(sourceOptions).find((option) => option.checked)?.value || 'all';
    const name = platform === 'all' ? '全网' : musicPlatforms.find((p) => p.id === platform)?.name || '';
    sourceOptions.forEach((input) => { input.disabled = true; });
    if (more) more.disabled = true;
    submit.disabled = true;
    submit.classList.add('busy');
    report(linksOnly ? '正在解析链接…' : `正在搜索 · ${name}…`);
    try {
      const result = linksOnly ? await api.musicLink(state.query) : await api.musicSearch(platform, state.query, page);
      state.page = page;
      state.items = append ? [...new Map(state.items.concat(result.items).map((song) => [song.key, song])).values()] : result.items;
      const platformName = musicPlatforms.find((p) => p.id === result.platform)?.name;
      control('Title').textContent = linksOnly ? [result.title, platformName, `${result.items.length} 首`].filter(Boolean).join(' · ')
        : `「${state.query}」· ${name}` + (result.hiddenTrials ? `（已隐藏 ${result.hiddenTrials} 条试听片段）` : '');
      control('Results').hidden = !state.items.length;
      unobserveMusicRows(list);
      list.innerHTML = state.items.map((song) => songRow(song, { showSource: !linksOnly })).join('');
      list.querySelectorAll('[data-member]').forEach((row) => freeSourceObserver.observe(row));
      if (more) more.hidden = !result.hasMore;
      if (linksOnly) autoAlternatives(list);
      control('All').checked = false;
      updatePicked();
      const partial = result.unavailable?.length ? `${result.unavailable.join('、')} 暂未响应。` : '';
      report([state.items.length ? '' : '没有找到相关歌曲。', partial].filter(Boolean).join(' '));
    } catch (error) { report(clean(error.message), 'error'); }
    finally {
      sourceOptions.forEach((input) => { input.disabled = false; });
      if (more) more.disabled = false;
      submit.disabled = false;
      submit.classList.remove('busy');
    }
  }
  control('Form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const query = control('Query').value.trim();
    if (linksOnly && !MUSIC_LINK.test(findLink(query)?.url || '')) {
      report('请粘贴歌曲、歌单或专辑的分享链接。', 'error');
      return;
    }
    if (!query) { report('请输入歌名、歌手或专辑。', 'error'); return; }
    state.query = query;
    load();
  });
  more?.addEventListener('click', () => load(true));
  if (!linksOnly) $('musicSources').addEventListener('change', () => { if (state.query) load(); });
  control('All').addEventListener('change', (e) => {
    const freeKeys = new Set(state.items.filter((song) => song.free).map((song) => song.key));
    list.querySelectorAll('.pick').forEach((input) => {
      input.checked = e.target.checked && (freeKeys.has(input.dataset.key) || input.closest('.song').dataset.freeSource === 'true');
    });
    updatePicked();
  });
  list.addEventListener('change', (e) => { if (e.target.classList.contains('pick')) updatePicked(); });
  async function downloadSongs(keys) {
    try {
      const queued = await api.musicDownload(keys, control('Quality').value, control('Output').value);
      toast(`已加入下载：${queued.length} 首`);
    } catch (error) { toast(clean(error.message)); }
  }
  control('DownloadSel').addEventListener('click', () => {
    const keys = [...list.querySelectorAll('.pick:checked')].map((input) => input.dataset.key);
    if (keys.length) downloadSongs(keys);
  });
  list.addEventListener('click', async (e) => {
    const view = e.target.closest('[data-music-view]');
    if (view) { await api.openExternal(view.dataset.musicView).catch((error) => toast(clean(error.message))); return; }
    const dl = e.target.closest('[data-dl]');
    if (dl) { downloadSongs([dl.dataset.dl]); return; }
    const alt = e.target.closest('[data-alt]');
    if (alt) await toggleAlternatives(alt);
  });
  // 链接解析后自动为需会员的歌曲换源，逐首进行，避免并发请求过多
  async function autoAlternatives(scope) {
    for (const alt of [...scope.querySelectorAll('[data-alt]')]) {
      if (!alt.isConnected) return;
      const row = alt.closest('.song');
      if (row.nextElementSibling?.classList.contains('alts')) continue;
      await toggleAlternatives(alt);
    }
  }
  async function toggleAlternatives(alt) {
    const row = alt.closest('.song');
    const open = row.nextElementSibling?.classList.contains('alts') ? row.nextElementSibling : null;
    if (open) { unobserveMusicRows(open); open.remove(); return; }
    alt.disabled = true; alt.textContent = '查找中…';
    try {
      const matches = await api.musicAlternatives(alt.dataset.alt);
      const original = state.items.find((song) => song.key === alt.dataset.alt);
      const recommendedKey = pickRecommended(original, matches);
      const altRow = (song) => songRow(song, { alt: true, showSource: !linksOnly, recommended: song.key === recommendedKey });
      const box = document.createElement('li');
      box.className = 'alts';
      box.innerHTML = matches.length
        ? `<p>在其他平台找到 ${matches.length} 个版本（免费的排在前面）：</p><ul class="song-list">${matches.slice(0, ALT_PREVIEW).map(altRow).join('')}</ul>`
          + (matches.length > ALT_PREVIEW ? `<button class="alts-all" type="button">查看全部 ${matches.length} 个版本</button>` : '')
        : '<p>其他平台没有找到同名同歌手的版本。</p>';
      box.querySelector('.alts-all')?.addEventListener('click', () => showAllAlternatives(original, matches.map(altRow).join('')));
      row.after(box);
      box.querySelectorAll('[data-member]').forEach((candidate) => freeSourceObserver.observe(candidate));
    } catch (error) { toast(clean(error.message)); }
    finally { alt.disabled = false; alt.textContent = '换源'; }
  }
}
bindMusicPage('music', { linksOnly: true });
bindMusicPage('musicSearch');
$('openMusicDir').addEventListener('click', () => api.musicOpenDir());
document.addEventListener('error', (e) => {
  if (e.target.classList?.contains('searchable-thumb')) e.target.hidden = true;
  else if (e.target.classList?.contains('cover')) e.target.removeAttribute('src');
}, true);

// ---------- music batch ----------
// One song per line: title, "artist - title", or a song / playlist / album link.
function mbLines(text) {
  const seen = new Set();
  const out = [];
  for (let raw of String(text).split(/\r?\n/)) {
    raw = raw.trim();
    if (!raw || raw.startsWith('#') || /^\[\d{2}:\d{2}/.test(raw)) continue; // skip comments and lrc lines
    const link = (raw.match(/https?:\/\/[^\s"'<>，。]+/) || [])[0];
    const value = link || raw.replace(/^\s*\d+[.、)\]]\s*/, '');
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push(link && MUSIC_LINK.test(link) ? { kind: 'link', value: link } : { kind: 'name', value });
  }
  return out;
}
function mbDetect() {
  const lines = mbLines($('mbText').value);
  const links = lines.filter((l) => l.kind === 'link').length;
  $('mbDetect').innerHTML = lines.length
    ? `<b>共 ${lines.length} 行</b><span class="chip">歌名 ${lines.length - links}</span>${links ? `<span class="chip">歌曲 / 歌单链接 ${links}</span>` : ''}`
    : '<span class="muted small">还没有输入歌曲</span>';
  return lines;
}
$('mbText').addEventListener('input', mbDetect);
$('mbPaste').addEventListener('click', async () => {
  const text = (await api.readClipboard()).trim();
  if (!text) { toast('剪贴板里没有文字。'); return; }
  $('mbText').value = ($('mbText').value.trim() ? $('mbText').value.trimEnd() + '\n' : '') + text;
  mbDetect();
});
$('mbFile').addEventListener('change', async () => {
  const file = $('mbFile').files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { toast('文件太大，请导入 2MB 以内的文本文件。'); return; }
  $('mbText').value = ($('mbText').value.trim() ? $('mbText').value.trimEnd() + '\n' : '') + await file.text();
  $('mbFile').value = '';
  const n = mbDetect().length;
  toast(n ? `已导入 ${n} 行` : '文件里没有找到歌曲。');
});
$('mbClear').addEventListener('click', () => { $('mbText').value = ''; mbDetect(); });

const mb = { items: [], running: 0, stopping: false, platform: 'auto', quality: 'lossless', logins: {} };
const MBSTATE = { waiting: ['等待中', ''], matching: ['匹配中', 'working'], expanding: ['解析链接中', 'working'], queued: ['已加入下载', 'queued'], vip: ['需会员，已跳过', 'vip'], failed: ['失败', 'failed'], expanded: ['已展开', 'skipped'], stopped: ['已停止', 'skipped'] };
function renderMb() {
  const items = mb.items;
  $('mbListCard').hidden = !items.length;
  const ok = items.filter((i) => i.state === 'queued').length;
  const vip = items.filter((i) => i.state === 'vip').length;
  const bad = items.filter((i) => i.state === 'failed').length;
  const active = items.filter((i) => ['waiting', 'matching', 'expanding'].includes(i.state)).length;
  const done = items.length - active;
  $('mbSummary').textContent = items.length ? `${ok} 首已加入下载${vip ? ` · ${vip} 首需会员` : ''}${bad ? ` · ${bad} 首失败` : ''}${active ? ` · ${active} 首处理中` : ''}` : '';
  $('mbBar').style.width = items.length ? (done / items.length) * 100 + '%' : '0';
  $('mbRetry').hidden = !bad || mb.running > 0;
  $('mbStop').hidden = !mb.running;
  $('musicBatchBadge').hidden = !active; $('musicBatchBadge').textContent = active;
  const btn = $('mbStart');
  btn.disabled = mb.running > 0; btn.classList.toggle('busy', mb.running > 0);
  btn.querySelector('span').textContent = mb.running ? '批量处理中' : '开始批量下载';
  $('mbList').innerHTML = items.map((i) => {
    const [text, cls] = MBSTATE[i.state];
    const title = i.song ? `${i.song.title}` : i.value;
    const sub = i.note || (i.song ? [i.song.artist, i.song.platformName].filter(Boolean).join(' · ') : (i.kind === 'link' ? '链接' : '待匹配'));
    return `<li title="${esc(i.value)}">${i.song ? mark(i.song.platform) : '<i class="mark m-other"><svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></i>'}
      <div class="bt"><b>${esc(title)}</b><span>${esc(sub)}</span></div><span class="bstate ${cls}">${esc(text)}</span></li>`;
  }).join('');
}
// Paid songs are only queued for a platform the user is signed in to; otherwise they are skipped.
const mbAllowed = (song) => song.free || mb.logins[song.platform];
async function mbQueue(item, song) {
  item.song = song;
  if (!mbAllowed(song)) { item.state = 'vip'; item.note = `${song.artist ? song.artist + ' · ' : ''}${song.platformName}：需会员，登录有会员的账号后可下载`; return; }
  await api.musicDownload([song.key], mb.quality, item.output);
  item.state = 'queued'; item.note = [song.artist, song.platformName].filter(Boolean).join(' · ');
}
async function mbWorker() {
  while (!mb.stopping) {
    const item = mb.items.find((i) => i.state === 'waiting');
    if (!item) break;
    try {
      if (item.kind === 'link') {
        item.state = 'expanding'; renderMb();
        const r = await api.musicLink(item.value);
        const known = new Set(mb.items.filter((i) => i.song).map((i) => i.song.key));
        const fresh = r.items.filter((s) => !known.has(s.key));
        if (fresh.length === 1 && !r.title) { await mbQueue(item, fresh[0]); }
        else {
          const index = mb.items.indexOf(item);
          const children = fresh.map((s) => ({ kind: 'song', value: s.title, state: 'waiting', song: s, output: item.output }));
          mb.items.splice(index + 1, 0, ...children);
          item.state = 'expanded'; item.value = r.title || item.value; item.note = `已展开为 ${fresh.length} 首`;
        }
      } else if (item.kind === 'song') {
        item.state = 'matching'; renderMb();
        await mbQueue(item, item.song);
      } else {
        item.state = 'matching'; renderMb();
        await mbQueue(item, await api.musicMatch(item.value, mb.platform));
      }
    } catch (error) { item.state = 'failed'; item.note = clean(error.message).split('\n')[0]; }
    renderMb();
  }
}
async function runMb() {
  if (mb.running) return;
  mb.stopping = false;
  mb.running = 1; renderMb(); // show "processing" right away, before the login lookup returns
  mb.logins = await api.loginStatus().catch(() => ({}));
  const workers = Math.min(2, mb.items.filter((i) => i.state === 'waiting').length);
  mb.running = workers;
  renderMb();
  await Promise.all(Array.from({ length: workers }, () => mbWorker().finally(() => { mb.running--; renderMb(); })));
  if (mb.stopping) mb.items.forEach((i) => { if (i.state === 'waiting') i.state = 'stopped'; });
  renderMb();
  if (!mb.stopping) toast(`批量处理完成：${mb.items.filter((i) => i.state === 'queued').length} 首已加入下载`);
}
$('mbStart').addEventListener('click', () => {
  if (mb.running) return;
  const lines = mbDetect();
  if (!lines.length) { toast('请先输入歌名或粘贴链接。'); $('mbText').focus(); return; }
  mb.platform = $('mbPlatform').value;
  mb.quality = $('mbQuality').value;
  const output = $('mbOutput').value;
  mb.items.push(...lines.map((l) => ({ ...l, state: 'waiting', output })));
  $('mbText').value = ''; mbDetect();
  runMb();
});
$('mbStop').addEventListener('click', () => { mb.stopping = true; toast('正在停止：当前这首处理完后不再继续。'); });
$('mbRetry').addEventListener('click', () => { mb.items.forEach((i) => { if (i.state === 'failed' || i.state === 'stopped') { i.state = 'waiting'; i.note = ''; } }); runMb(); });
$('mbReset').addEventListener('click', () => { if (mb.running) { toast('请先停止当前批量任务。'); return; } mb.items = []; renderMb(); });

// ---------- batch download ----------
const LINK_RE = /https?:\/\/[^\s"'<>，。！？、；：【】（）《》]+/gi;
function allLinks(text) {
  const seen = new Set();
  const out = [];
  for (const m of String(text).matchAll(LINK_RE)) {
    const url = m[0].replace(/[),.;!?]+$/, '');
    const key = url.replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase();
    // Keep the query for sites that need it (YouTube ?v=, 小红书 xsec_token); dedupe on the full link then.
    const full = url.toLowerCase();
    if (seen.has(full) || (seen.has(key) && !/[?&](v|list|xsec_token|p)=/.test(url))) continue;
    seen.add(full); seen.add(key);
    out.push({ url, ...(findLink(url) || { id: 'other', name: '其他网站' }) });
  }
  return out;
}
function showDetected() {
  const links = allLinks($('batchText').value);
  if (!links.length) { $('batchDetect').innerHTML = '<span class="muted small">还没有识别到链接</span>'; return links; }
  const counts = new Map();
  for (const l of links) counts.set(l.id, { name: l.name, n: (counts.get(l.id)?.n || 0) + 1 });
  $('batchDetect').innerHTML = `<b>已识别 ${links.length} 个链接</b>` + [...counts].map(([id, c]) => `<span class="chip">${mark(id)}${esc(c.name)} ${c.n}</span>`).join('');
  return links;
}
$('batchText').addEventListener('input', showDetected);
$('batchPaste').addEventListener('click', async () => {
  const text = (await api.readClipboard()).trim();
  if (!text) { toast('剪贴板里没有文字。'); return; }
  $('batchText').value = ($('batchText').value.trim() ? $('batchText').value.trimEnd() + '\n' : '') + text;
  showDetected();
});
$('batchFile').addEventListener('change', async () => {
  const file = $('batchFile').files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { toast('文件太大，请导入 2MB 以内的文本文件。'); return; }
  const text = await file.text();
  $('batchText').value = ($('batchText').value.trim() ? $('batchText').value.trimEnd() + '\n' : '') + text;
  $('batchFile').value = '';
  const n = showDetected().length;
  toast(n ? `已导入，共识别 ${n} 个链接` : '文件里没有找到链接。');
});
$('batchClear').addEventListener('click', () => { $('batchText').value = ''; showDetected(); });

const batch = { items: [], running: 0, stopping: false, quality: 'best' };
const BSTATE = { waiting: ['等待中', ''], parsing: ['解析中', 'working'], expanding: ['展开合集中', 'working'], queued: ['已加入下载', 'queued'], failed: ['失败', 'failed'], expanded: ['已展开', 'skipped'], stopped: ['已停止', 'skipped'] };
function pickChoice(choices, quality) {
  const videos = choices.filter((c) => !c.audio && !c.images);
  const images = choices.find((c) => c.images);
  if (!videos.length) return images || choices[0];
  if (quality === 'audio') return choices.find((c) => c.audio) || videos[0];
  if (quality === 'best') return videos[0];
  const cap = Number(quality);
  const within = videos.filter((c) => c.height && c.height <= cap).sort((a, b) => b.height - a.height);
  return within[0] || videos.slice().sort((a, b) => (a.height || 0) - (b.height || 0))[0];
}
function renderBatch() {
  const items = batch.items;
  $('batchListCard').hidden = !items.length;
  const done = items.filter((i) => ['queued', 'failed', 'expanded', 'stopped'].includes(i.state)).length;
  const ok = items.filter((i) => i.state === 'queued').length;
  const bad = items.filter((i) => i.state === 'failed').length;
  const active = items.filter((i) => ['waiting', 'parsing', 'expanding'].includes(i.state)).length;
  $('batchSummary').textContent = items.length ? `${ok} 个已加入下载${bad ? ` · ${bad} 个失败` : ''}${active ? ` · ${active} 个处理中` : ''}` : '';
  $('batchBar').style.width = items.length ? (done / items.length) * 100 + '%' : '0';
  $('batchRetry').hidden = !bad || batch.running > 0;
  $('batchStop').hidden = !batch.running;
  $('batchBadge').hidden = !active; $('batchBadge').textContent = active;
  const btn = $('batchStart');
  btn.disabled = batch.running > 0; btn.classList.toggle('busy', batch.running > 0);
  btn.querySelector('span').textContent = batch.running ? '批量处理中' : '开始批量下载';
  $('batchList').innerHTML = items.map((i) => {
    const [text, cls] = BSTATE[i.state];
    return `<li title="${esc(i.url)}">${mark(i.id)}<div class="bt"><b>${esc(i.title || i.url)}</b><span>${esc(i.note || (i.title ? i.url : i.name))}</span></div><span class="bstate ${cls}">${esc(i.state === 'failed' ? '失败' : text)}</span></li>`;
  }).join('');
}
// Author homepages, channels and playlists expand into their videos instead of downloading directly.
const EXPANDABLE = [/douyin\.com\/user\//, /kuaishou\.com\/profile\//, /xiaohongshu\.com\/user\/profile\//,
  /youtube\.com\/(playlist\?|channel\/|@|c\/|user\/)/i, /youtube\.com\/.*[?&]list=/i, /youtu\.?be.*[?&]list=/i,
  /bilibili\.com\/(space|list|medialist)/i, /space\.bilibili\.com/i, /x\.com\/[^/]+\/?$/i, /twitter\.com\/[^/]+\/?$/i];
const isExpandable = (url) => EXPANDABLE.some((re) => re.test(url));
async function expandItem(item) {
  item.state = 'expanding'; item.note = ''; renderBatch();
  const stop = api.onExpandProgress((n) => { item.note = `正在收集作品… 已找到 ${n} 个`; renderBatch(); });
  try {
    const list = await api.expandPlaylist(item.url);
    const known = new Set(batch.items.map((i) => i.url));
    const fresh = list.entries.filter((e) => !known.has(e.url));
    const index = batch.items.indexOf(item);
    batch.items.splice(index + 1, 0, ...fresh.map((e) => ({ url: e.url, title: e.title, state: 'waiting', ...(findLink(e.url) || { id: item.id, name: item.name }) })));
    item.state = 'expanded'; item.title = list.title || item.title; item.note = `已展开为 ${fresh.length} 个视频`;
  } catch (inner) { item.state = 'failed'; item.note = clean(inner.message).split('\n')[0]; }
  finally { stop(); }
}
async function batchWorker() {
  while (!batch.stopping) {
    const item = batch.items.find((i) => i.state === 'waiting');
    if (!item) break;
    if (isExpandable(item.url)) { await expandItem(item); renderBatch(); continue; }
    item.state = 'parsing'; item.note = ''; renderBatch();
    try {
      const info = await api.parse(item.url);
      item.title = info.title;
      const choice = pickChoice(info.choices, batch.quality);
      await api.download(info.parseId, choice.id);
      item.state = 'queued'; item.note = `${choice.label}${choice.codec ? ' · ' + choice.codec : ''}`;
    } catch (error) {
      const message = clean(error.message);
      if (/^这是合集或播放列表/.test(message)) await expandItem(item);
      else { item.state = 'failed'; item.note = message.split('\n')[0]; }
    }
    renderBatch();
  }
}
async function runBatch() {
  if (batch.running) return;
  batch.stopping = false;
  const workers = Math.min(2, batch.items.filter((i) => i.state === 'waiting').length);
  batch.running = workers;
  renderBatch();
  await Promise.all(Array.from({ length: workers }, () => batchWorker().finally(() => { batch.running--; renderBatch(); })));
  if (batch.stopping) batch.items.forEach((i) => { if (i.state === 'waiting') i.state = 'stopped'; });
  renderBatch();
  const ok = batch.items.filter((i) => i.state === 'queued').length;
  if (!batch.stopping) toast(`批量处理完成：${ok} 个视频已加入下载`);
}
$('batchStart').addEventListener('click', () => {
  const links = showDetected();
  if (!links.length) { toast('请先粘贴视频链接。'); $('batchText').focus(); return; }
  batch.quality = $('batchQuality').value;
  const known = new Set(batch.items.filter((i) => i.state !== 'failed').map((i) => i.url));
  const fresh = links.filter((l) => !known.has(l.url));
  if (!fresh.length) { toast('这些链接已经在队列里了。'); return; }
  batch.items.push(...fresh.map((l) => ({ url: l.url, id: l.id, name: l.name, state: 'waiting' })));
  $('batchText').value = ''; showDetected();
  runBatch();
});
$('batchStop').addEventListener('click', () => { batch.stopping = true; toast('正在停止：当前解析完成后不再继续。'); });
$('batchRetry').addEventListener('click', () => { batch.items.forEach((i) => { if (i.state === 'failed' || i.state === 'stopped') { i.state = 'waiting'; i.note = ''; } }); runBatch(); });
$('batchReset').addEventListener('click', () => {
  if (batch.running) { toast('请先停止当前批量任务。'); return; }
  batch.items = []; renderBatch();
});

// ---------- tasks ----------
const tasks = new Map();
let filter = 'all';
let musicFilter = 'all';
const ACTIVE = (t) => t.status === 'running' || t.status === 'queued';
function phaseText(t) {
  if (t.status === 'queued') return '排队中';
  if (t.status === 'done') return '已完成';
  if (t.status === 'canceled') return '已取消';
  if (t.status === 'paused') return '已暂停 · 可继续';
  if (t.status === 'error') return '失败：' + t.error;
  if (t.phase === 'preparing') return '准备中…';
  if (t.phase === 'music-switching') return '正在寻找同版本音源…';
  if (t.phase === 'merging') return '正在无损合并音视频…';
  if (t.phase === 'audio-converting') return `正在转换为 ${t.codec}…`;
  if (t.phase === 'transcoding') return `正在转码为 H.264${t.total ? ' · ' + Math.min(100, t.downloaded).toFixed(0) + '%' : '…'}`;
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
  if (t.status === 'paused' && t.resumable) actions.push(['retry', ICON.play, '继续下载']);
  else if ((t.status === 'error' || t.status === 'canceled') && t.resumable) actions.push(['retry', ICON.retry, '重试']);
  if (t.status !== 'running') actions.push(['remove', ICON.trash, '删除记录（不删除文件）']);
  const indeterminate = t.status === 'running' && (!t.total || ['merging', 'preparing', 'transcoding', 'audio-converting'].includes(t.phase));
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
    const all = [...tasks.values()].sort((a, b) => b.createdAt - a.createdAt);
    // Each workspace shows its own tasks: videos on the video side, songs on the music side.
    const list = all.filter((t) => t.engine !== 'music');
    sync($('recentList'), list.slice(0, 4));
    sync($('taskList'), list.filter(MATCH[filter]));
    const active = list.filter(ACTIVE);
    $('taskCount').textContent = list.length ? `共 ${list.length} 个任务${active.length ? `，${active.length} 个进行中` : ''}` : '还没有任务';
    $('navBadge').hidden = !active.length; $('navBadge').textContent = active.length;
    const musicTasks = all.filter((t) => t.engine === 'music');
    sync($('musicRecentList'), musicTasks.slice(0, 4));
    sync($('musicTaskList'), musicTasks.filter(MATCH[musicFilter]));
    const musicActive = musicTasks.filter(ACTIVE).length;
    $('musicBadge').hidden = !musicActive; $('musicBadge').textContent = musicActive;
    $('musicCount').textContent = musicTasks.length ? `共 ${musicTasks.length} 首${musicActive ? `，${musicActive} 首进行中` : ''}` : '还没有任务';
    activity(all.filter(ACTIVE));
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
  await api.clearFinished('video');
  for (const [id, t] of tasks) if (!ACTIVE(t) && t.engine !== 'music') tasks.delete(id);
  render();
});
$('clearMusicDone').addEventListener('click', async () => {
  await api.clearFinished('music');
  for (const [id, t] of tasks) if (!ACTIVE(t) && t.engine === 'music') tasks.delete(id);
  render();
});
$('openMusicDir2').addEventListener('click', () => api.musicOpenDir());
document.querySelectorAll('input[name=mtf]').forEach((r) => r.addEventListener('change', () => { musicFilter = r.value; render(); }));
$('openVideoDir').addEventListener('click', () => api.reveal('').catch((error) => toast(clean(error.message))));
$('openFolder').addEventListener('click', () => (musicWorkspace ? api.musicOpenDir() : api.reveal('')).catch((error) => toast(clean(error.message))));

// ---------- settings ----------
const settingsTabs = [...document.querySelectorAll('.settings-tabs [role=tab]')];
function selectSettingsTab(tab) {
  for (const option of settingsTabs) {
    const selected = option === tab;
    option.setAttribute('aria-selected', String(selected));
    option.tabIndex = selected ? 0 : -1;
    $(option.getAttribute('aria-controls')).hidden = !selected;
  }
  if (tab.id === 'settingsUpdatesTab') refreshEngine();
}
for (const [index, tab] of settingsTabs.entries()) {
  tab.addEventListener('click', () => selectSettingsTab(tab));
  tab.addEventListener('keydown', (event) => {
    const length = settingsTabs.length;
    const target = { ArrowLeft: (index + length - 1) % length, ArrowRight: (index + 1) % length, Home: 0, End: length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = settingsTabs[target];
    selectSettingsTab(next);
    next.focus();
  });
}

// 下载页「去设置」：跳到对应设置分组，并用提示色框选动画告诉用户在这里设置
const spotTip = document.createElement('p');
spotTip.className = 'spot-tip';
spotTip.textContent = '在这里设置，修改后自动保存';
document.addEventListener('click', (e) => {
  const trigger = e.target.closest('[data-spot]');
  if (!trigger) return;
  const group = $(trigger.dataset.spot);
  go('settings');
  selectSettingsTab($(group.closest('[role=tabpanel]').getAttribute('aria-labelledby')));
  group.classList.remove('spotlight');
  void group.offsetWidth; // 重新触发动画
  group.classList.add('spotlight');
  spotTip.textContent = trigger.dataset.spotTip || '在这里设置，修改后自动保存';
  group.querySelector('h3').after(spotTip);
  group.scrollIntoView({ behavior: 'smooth', block: 'center' });
  clearTimeout(spotTip.timer);
  spotTip.timer = setTimeout(() => { group.classList.remove('spotlight'); spotTip.remove(); }, 4000);
});

function musicFolder() {
  return settings.musicDir || (settings.downloadDir ? `${settings.downloadDir.replace(/[\\/]+$/, '')}\\音乐` : '');
}
function renderWorkspaceFolder() {
  const dir = musicWorkspace ? musicFolder() : settings.downloadDir;
  $('sideFolderLabel').textContent = musicWorkspace ? '音乐文件夹' : '视频文件夹';
  $('sideDir').textContent = dir || '—';
  $('openFolder').title = dir ? '打开 ' + dir : '打开下载文件夹';
}

function applyMusicSearchDefault() {
  const preferred = settings.musicSearchPlatform || 'all';
  const select = $('musicSearchPlatformDefault');
  select.value = [...select.options].some((option) => option.value === preferred) ? preferred : 'all';
  const option = [...document.querySelectorAll('#musicSources input')].find((input) => input.value === select.value);
  if (!option || option.checked) return;
  option.checked = true;
  option.dispatchEvent(new Event('change', { bubbles: true }));
}

function renderSettings() {
  $('dirLabel').textContent = settings.downloadDir;
  $('concurrency').value = String(settings.concurrency);
  $('subfolder').checked = settings.subfolderByPlatform;
  $('autoUpdate').checked = settings.autoCheckUpdate !== false;
  $('compatCodec').checked = settings.codecMode !== 'efficient';
  for (const key of ['saveCover', 'saveSubtitle', 'saveDanmaku', 'transcodeH264', 'closeToTray', 'notifyOnDone', 'autoResume', 'saveLyrics', 'embedTags', 'clipboardWatch', 'musicdlEnabled']) $(key).checked = !!settings[key];
  $('musicDirLabel').textContent = musicFolder();
  $('resetMusicDir').hidden = !settings.musicDir;
  $('musicQualityDefault').value = settings.musicQuality || 'lossless';
  for (const id of ['musicQuality', 'musicSearchQuality', 'mbQuality']) {
    if (!$(id).dataset.touched) $(id).value = settings.musicQuality || 'lossless';
  }
  for (const id of ['musicOutputDefault', 'musicOutput', 'musicSearchOutput', 'mbOutput']) {
    const select = $(id);
    if (!select.dataset.touched) select.value = settings.musicOutput === 'mp3' ? 'mp3' : 'wav';
  }
  document.querySelectorAll('input[name=proxy]').forEach((r) => { r.checked = r.value === settings.proxyMode; });
  $('proxyUrl').hidden = settings.proxyMode !== 'custom';
  $('proxyUrl').value = settings.proxyUrl || '';
  $('proxyStatus').textContent = { system: '使用 Windows 系统代理。', none: '应用直接连接各平台。', custom: '填写代理软件的地址和端口。留空时跟随系统。' }[settings.proxyMode];
  $('saveHint').textContent = '保存到 ' + settings.downloadDir;
  renderWorkspaceFolder();
}
async function save(patch) {
  try { settings = await api.setSettings(patch); renderSettings(); } catch (error) { toast(clean(error.message)); renderSettings(); }
}
async function chooseDownloadFolder(choose) {
  try { settings = await choose(); renderSettings(); } catch (error) { toast(clean(error.message)); }
}
$('chooseDir').addEventListener('click', () => chooseDownloadFolder(api.chooseDir));
$('concurrency').addEventListener('change', () => save({ concurrency: Number($('concurrency').value) }));
$('subfolder').addEventListener('change', () => save({ subfolderByPlatform: $('subfolder').checked }));
$('autoUpdate').addEventListener('change', () => save({ autoCheckUpdate: $('autoUpdate').checked }));
$('compatCodec').addEventListener('change', () => save({ codecMode: $('compatCodec').checked ? 'compatible' : 'efficient' }));
$('chooseMusicDir').addEventListener('click', () => chooseDownloadFolder(api.musicChooseDir));
$('resetMusicDir').addEventListener('click', () => save({ musicDir: '' }));
$('musicQualityDefault').addEventListener('change', () => save({ musicQuality: $('musicQualityDefault').value }));
$('musicOutputDefault').addEventListener('change', () => save({ musicOutput: $('musicOutputDefault').value }));
$('musicSearchPlatformDefault').addEventListener('change', () => save({ musicSearchPlatform: $('musicSearchPlatformDefault').value }).then(applyMusicSearchDefault));
for (const id of ['musicQuality', 'musicSearchQuality', 'mbQuality', 'musicOutput', 'musicSearchOutput', 'mbOutput']) {
  $(id).addEventListener('change', () => { $(id).dataset.touched = '1'; });
}
for (const key of ['saveCover', 'saveSubtitle', 'saveDanmaku', 'transcodeH264', 'closeToTray', 'notifyOnDone', 'autoResume', 'saveLyrics', 'embedTags', 'clipboardWatch', 'musicdlEnabled']) {
  $(key).addEventListener('change', () => save({ [key]: $(key).checked }));
}
document.querySelectorAll('input[name=proxy]').forEach((r) => r.addEventListener('change', () => save({ proxyMode: r.value })));
$('proxyUrl').addEventListener('change', () => save({ proxyUrl: $('proxyUrl').value }));

const LOGIN_HINT = { netease: '会员歌曲与无损音质', qq: '会员歌曲与 320k / 无损', kugou: '会员歌曲', kuwo: '会员歌曲', migu: '收费歌曲与高音质', bilibili: '解锁高码率与大会员画质', youtube: '受限视频、确认非机器人', x: '敏感内容、受保护账号', tiktok: '受限视频', douyin: '减少验证弹窗', kuaishou: '减少滑块验证', xiaohongshu: '网页版需要登录才能解析' };
async function refreshLogins() {
  const state = await api.loginStatus();
  const loginRow = (p) => `<li class="${state[p.id] ? 'on' : ''}">${mark(p.id)}
    <div class="who"><b>${esc(p.name)}</b><span>${state[p.id] ? '已登录' : esc(LOGIN_HINT[p.id] || '未登录')}</span></div>
    <div class="btns">${state[p.id] ? `<button class="secondary" data-logout="${p.id}">退出</button>` : ''}
    <button class="secondary${state[p.id] ? '' : ' solid'}" data-login="${p.id}">${state[p.id] ? '重新登录' : '登录'}</button></div></li>`;
  $('logins').innerHTML = '<li class="login-group">视频平台</li>' + platforms.map(loginRow).join('')
    + '<li class="login-group">音乐平台</li>' + musicPlatforms.map(loginRow).join('');
}
// Google 不允许在内嵌窗口登录：直接打开电脑上的浏览器登录，其余导入方式收在下面备用
let ytLogin = null; // 已打开的登录弹窗
// fromParse：解析时自动触发的登录，由解析流程负责打开浏览器和报告结果
function showYoutubeLogin({ fromParse = false } = {}) {
  if (ytLogin) return;
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = `<section class="modal yt-login" role="dialog" aria-modal="true" aria-label="登录 YouTube">
    <header><h3>登录 YouTube</h3><button class="secondary" type="button" data-close>取消</button></header>
    <p>请在打开的浏览器窗口里登录，完成后窗口会自动关闭。如果已经登录但窗口没有关闭，或浏览器显示报错页面，请点「我已登录，继续」；仍不行就在下面换个浏览器。</p>
    <p class="status" role="status" aria-live="polite"></p>
    <button class="secondary solid" type="button" data-finish hidden>我已登录，继续</button>
    <button class="secondary solid" type="button" data-act="retry" hidden>重新打开登录窗口</button>
    <details><summary>其他登录方式</summary>
      <div class="yt-way" data-browsers hidden><div><b>换个浏览器登录</b><span>会关掉当前的登录窗口，用选中的浏览器重新打开。</span></div></div>
      <div class="yt-way"><div><b>从 Firefox 导入</b><span>先在 Firefox 里登录 YouTube，再点「导入」。</span></div><button class="secondary" type="button" data-import="firefox">导入</button></div>
      <div class="yt-way"><div><b>导入 Cookie 文件</b><span>txt、json、csv、har、sqlite 等都可以，格式自动识别。文件等同于登录凭证，导入后请删除。</span></div><button class="secondary" type="button" data-import="file">选择文件</button></div>
      <div class="yt-way"><div><b>粘贴 Cookie</b><span>扩展导出的内容、请求头或「复制为 cURL」都能识别。</span><textarea rows="3" spellcheck="false" aria-label="粘贴 Cookie 内容"></textarea></div><button class="secondary" type="button" data-import="paste">识别并导入</button></div>
    </details></section>`;
  const state = mask.querySelector('.status');
  const retry = mask.querySelector('[data-act="retry"]');
  const finish = mask.querySelector('[data-finish]');
  const setState = (text, error = false) => { state.className = 'status' + (error ? ' error' : ''); state.textContent = text; };
  const remove = () => { mask.remove(); document.removeEventListener('keydown', onKey); ytLogin = null; };
  // 关闭弹窗就放弃等待中的浏览器登录，不留下看不见的等待
  const close = () => { remove(); api.youtubeLoginAction('cancel').catch(() => {}); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const act = (action) => api.youtubeLoginAction(action).catch((error) => setState(clean(error.message), true));
  function phase(name, message) {
    finish.hidden = name !== 'waiting';
    retry.hidden = name !== 'failed';
    if (name === 'waiting') setState('正在等待登录…');
    if (name === 'reading') setState('正在读取登录信息，最多需要半分钟…');
    if (name === 'failed') { setState(clean(message) + '也可以在下面换一种方式。', true); mask.querySelector('details').open = true; }
    if (name === 'end' && fromParse) remove();
  }
  async function run(source) {
    const browser = source === 'browser';
    const pasted = source === 'paste' ? mask.querySelector('textarea').value.trim() : '';
    if (source === 'paste' && !pasted) { setState('请先粘贴内容。', true); return; }
    if (browser) setState('正在打开浏览器…');
    else { mask.querySelectorAll('details button').forEach((b) => { b.disabled = true; }); setState('正在导入…'); }
    try {
      const result = await api.importYoutubeLogin(source, pasted);
      if (result) { if (mask.isConnected) close(); toast('YouTube 已登录。'); refreshLogins(); } else setState('');
    } catch (error) {
      setState(clean(error.message), true);
    } finally { mask.querySelectorAll('details button').forEach((b) => { b.disabled = false; }); }
  }
  mask.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { close(); return; }
    if (e.target.closest('[data-finish]')) { act('finish'); return; }
    const choice = e.target.closest('[data-act]');
    if (choice) { finish.hidden = retry.hidden = true; setState('正在打开浏览器…'); act(choice.dataset.act); return; }
    const button = e.target.closest('[data-import]');
    if (button) run(button.dataset.import);
  });
  document.addEventListener('keydown', onKey);
  document.body.append(mask);
  ytLogin = { phase };
  api.youtubeBrowsers().then((list) => {
    const row = mask.querySelector('[data-browsers]');
    row.insertAdjacentHTML('beforeend', list.map((b) => `<button class="secondary" type="button" data-act="use:${b.id}">${esc(b.name)}</button>`).join(''));
    row.hidden = !list.length;
  }).catch(() => {});
  if (!fromParse) run('browser');
}
api.onYoutubeLogin(({ phase: name, message }) => {
  if ((name === 'waiting' || name === 'failed') && !ytLogin) showYoutubeLogin({ fromParse: true });
  ytLogin?.phase(name, message);
  if (name === 'end') refreshLogins();
});
$('logins').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.login === 'youtube') { showYoutubeLogin(); return; }
  b.disabled = true;
  try {
    if (b.dataset.login) { toast('在弹出的窗口中完成登录，然后关闭该窗口。'); await api.login(b.dataset.login); }
    if (b.dataset.logout) await api.logout(b.dataset.logout);
  } catch (error) { toast(clean(error.message)); }
  refreshLogins();
});
async function refreshEngine() {
  try {
    renderEngineInfo(await api.engineInfo());
    showEngineStatus(await api.engineStatus());
    showEngineStatus(await api.musicEngineStatus());
    showEngineStatus(await api.musicdlStatus());
  } catch (error) { $('engineStatus').textContent = clean(error.message); }
}
function renderEngineInfo(info) {
  $('engineVer').textContent = info.ytdlp ? `yt-dlp ${info.ytdlp} · ${info.runtime}` : '缺少 yt-dlp';
  $('musicEngineVer').textContent = info.music ? `版本 ${info.musicVersion}` : '缺失';
  $('musicEngineVer').className = 'small mono ' + (info.music ? 'muted' : 'bad');
  for (const [id, available] of [['ffmpegStatus', info.ffmpeg]]) {
    $(id).textContent = available ? '已就绪' : '缺失';
    $(id).className = 'engine-state ' + (available ? 'ready' : 'bad');
  }
}
function showEngineStatus(st) {
  const box = $({ music: 'musicEngineMsg', musicdl: 'musicdlMsg' }[st?.kind] || 'engineStatus');
  if (st && st.message) { box.textContent = st.message; box.className = 'small ' + (st.state === 'error' ? 'bad' : 'muted'); }
  if (st?.state === 'updated') api.engineInfo().then(renderEngineInfo).catch(() => {});
}
api.onEngineStatus(showEngineStatus);
$('updateEngine').addEventListener('click', async () => {
  const b = $('updateEngine');
  b.disabled = true;
  try { showEngineStatus(await api.updateEngine()); } catch (error) { $('engineStatus').textContent = clean(error.message); }
  b.disabled = false;
});

$('updateMusicEngine').addEventListener('click', async () => {
  const b = $('updateMusicEngine');
  b.disabled = true;
  try { showEngineStatus(await api.updateMusicEngine()); } catch (error) { $('musicEngineMsg').textContent = clean(error.message); }
  b.disabled = false;
});

$('updateMusicdl').addEventListener('click', async () => {
  const b = $('updateMusicdl');
  b.disabled = true;
  try { showEngineStatus(await api.updateMusicdl()); } catch (error) { $('musicdlMsg').textContent = clean(error.message); }
  b.disabled = false;
});
// 打开开关时立即开始安装，不必等下次启动
$('musicdlEnabled').addEventListener('change', () => { if ($('musicdlEnabled').checked) $('updateMusicdl').click(); });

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
$('updLater').addEventListener('click', () => { if (!updateBusy) $('updateMask').hidden = true; });
let updateBusy = false;
$('updGo').addEventListener('click', async () => {
  if (updateBusy) return;
  const running = [...tasks.values()].some(ACTIVE);
  if (running && !confirm('还有任务正在下载，安装更新会中断它们。继续吗？')) return;
  updateBusy = true;
  $('updGo').disabled = $('updLater').disabled = true;
  $('updGo').classList.add('busy');
  $('updGo').textContent = '下载中…';
  $('updProgress').hidden = false; $('updText').textContent = '正在准备…'; $('updBar').style.width = '3%';
  try { await api.installUpdate(); }
  catch (error) {
    updateBusy = false;
    $('updText').textContent = clean(error.message);
    $('updGo').classList.remove('busy');
    $('updGo').textContent = pendingUpdate && pendingUpdate.installable ? '重试下载' : '前往下载';
    $('updGo').disabled = $('updLater').disabled = false;
  }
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

// ---------- clipboard auto-detect ----------
// 设置开启后，窗口获得焦点时检查剪贴板；同一个链接只询问一次
let clipSeen = '';
let clipTarget = null;
async function checkClipboard() {
  if (!settings.clipboardWatch) return;
  const text = (await api.readClipboard().catch(() => '')).trim();
  const link = findLink(text);
  const url = link?.url;
  // 只提示已知平台的视频链接或音乐平台链接，避免任意网址都弹窗
  if (!url || url === clipSeen || (link.id === 'other' && !MUSIC_LINK.test(url))) return;
  clipSeen = url;
  const isMusic = MUSIC_LINK.test(url);
  clipTarget = { text, isMusic };
  $('clipPrompt').querySelector('span').textContent = `检测到${isMusic ? '音乐' : '视频'}链接：${url.length > 60 ? url.slice(0, 60) + '…' : url}`;
  $('clipPrompt').hidden = false;
}
window.addEventListener('focus', () => { checkClipboard(); });
$('clipPromptNo').addEventListener('click', () => { $('clipPrompt').hidden = true; });
$('clipPromptGo').addEventListener('click', () => {
  $('clipPrompt').hidden = true;
  if (!clipTarget) return;
  if (clipTarget.isMusic) {
    go('music');
    $('musicQuery').value = clipTarget.text;
    $('musicForm').requestSubmit();
  } else {
    go('home');
    $('url').value = clipTarget.text;
    detect({ auto: true });
  }
});

// ---------- 视频 / 音频剪辑 ----------
function fmtTime(sec) {
  sec = Math.max(0, sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = (sec % 60).toFixed(1).padStart(4, '0');
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + s;
}
// 支持 1:23.5、01:02:03、83.5 等写法
function parseTime(text) {
  const parts = String(text).trim().split(':').map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
  return parts.reduce((total, n) => total * 60 + n, 0);
}
function bindClip(prefix, kind) {
  const el = (suffix) => $(prefix + suffix);
  const media = el('Media'), track = el('Track'), wave = el('Wave');
  const sel = track.querySelector('.clip-sel'), head = track.querySelector('.clip-head');
  const handles = { in: track.querySelector('.clip-handle.in'), out: track.querySelector('.clip-handle.out') };
  const state = { file: null, duration: 0, in: 0, out: 0, peaks: null, playingSelection: false };
  const report = (text, kind2) => setStatus(prefix + 'Status', text, kind2);

  function render() {
    const d = state.duration || 1;
    const pct = (t) => (t / d * 100) + '%';
    handles.in.style.left = pct(state.in); handles.out.style.left = pct(state.out);
    sel.style.left = pct(state.in); sel.style.width = ((state.out - state.in) / d * 100) + '%';
    head.style.left = pct(media.currentTime || 0);
    el('Start').value = fmtTime(state.in); el('End').value = fmtTime(state.out);
    el('Len').textContent = fmtTime(state.out - state.in);
    el('Now').textContent = fmtTime(media.currentTime);
    el('Total').textContent = fmtTime(state.duration);
    if (wave) drawWave();
  }
  function drawWave() {
    const ratio = window.devicePixelRatio || 1;
    const w = wave.clientWidth, h = wave.clientHeight;
    if (!w) return;
    if (wave.width !== Math.round(w * ratio)) { wave.width = Math.round(w * ratio); wave.height = Math.round(h * ratio); }
    const ctx = wave.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!state.peaks) {
      ctx.fillStyle = '#8297a8'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('正在生成音谱波形…', w / 2, h / 2 + 4);
      return;
    }
    const peaks = state.peaks, barW = w / peaks.length, mid = h / 2;
    const inX = state.in / state.duration * w, outX = state.out / state.duration * w;
    for (let i = 0; i < peaks.length; i++) {
      const x = i * barW, amp = Math.max(1, peaks[i] * (h / 2 - 4));
      ctx.fillStyle = x >= inX && x <= outX ? '#2f6f95' : '#b9cfdf';
      ctx.fillRect(x, mid - amp, Math.max(1, barW - 0.4), amp * 2);
    }
  }
  const setIn = (t) => { state.in = Math.min(Math.max(0, t), state.out - 0.1); render(); };
  const setOut = (t) => { state.out = Math.max(Math.min(state.duration, t), state.in + 0.1); render(); };
  const timeAt = (clientX) => {
    const r = track.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * state.duration;
  };

  async function load(file) {
    state.file = file; state.peaks = null;
    el('Empty').hidden = true; el('Editor').hidden = false;
    el('Name').textContent = file.name; el('Meta').textContent = file.path;
    el('Progress').hidden = true; report('');
    media.src = file.url;
    if (kind === 'audio') {
      api.clipWaveform(file.token).then((result) => {
        if (state.file !== file) return;
        state.peaks = result.peaks;
        if (!state.duration && result.duration) { state.duration = result.duration; state.out = result.duration; }
        render();
      }).catch((error) => report('波形生成失败：' + clean(error.message), 'error'));
    }
  }
  media.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(media.duration)) { state.duration = media.duration; state.in = 0; state.out = media.duration; }
    el('Meta').textContent = state.file.path + (kind === 'video' && media.videoWidth ? ` · ${media.videoWidth}×${media.videoHeight}` : '');
    render();
  });
  media.addEventListener('error', () => { if (state.file) report(`无法预览这个${kind === 'video' ? '视频' : '音频'}格式，仍可填写时间直接导出。`, 'error'); });
  media.addEventListener('timeupdate', () => {
    if (state.playingSelection && media.currentTime >= state.out) { media.pause(); state.playingSelection = false; }
    render();
  });
  media.addEventListener('pause', () => { el('Play').textContent = '播放选区'; });
  media.addEventListener('play', () => { el('Play').textContent = '暂停'; });

  el('Choose').addEventListener('click', async () => {
    const file = await api.clipChoose(kind).catch((error) => { toast(clean(error.message)); return null; });
    if (file) load(file);
  });
  el('Play').addEventListener('click', () => {
    if (!media.paused) { media.pause(); return; }
    if (media.currentTime < state.in || media.currentTime >= state.out - 0.05) media.currentTime = state.in;
    state.playingSelection = true;
    media.play().catch(() => {});
  });
  el('SetIn').addEventListener('click', () => setIn(media.currentTime));
  el('SetOut').addEventListener('click', () => setOut(media.currentTime));
  for (const [field, apply] of [['Start', setIn], ['End', setOut]]) {
    el(field).addEventListener('change', () => {
      const t = parseTime(el(field).value);
      if (Number.isNaN(t)) { report('时间格式应为 分:秒，例如 1:23.5', 'error'); render(); return; }
      report(''); apply(t);
    });
  }
  // 拖动入点 / 出点；点击时间轴其他位置跳转播放位置
  track.addEventListener('pointerdown', (e) => {
    if (!state.duration) return;
    const which = e.target.dataset.handle;
    track.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const t = timeAt(ev.clientX);
      if (which === 'in') setIn(t);
      else if (which === 'out') setOut(t);
      else { media.currentTime = t; render(); }
    };
    move(e);
    const up = () => { track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); };
    track.addEventListener('pointermove', move);
    track.addEventListener('pointerup', up);
  });
  track.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 1 : 0.1;
    if (e.key === 'ArrowLeft') { media.currentTime = Math.max(0, media.currentTime - step); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { media.currentTime = Math.min(state.duration, media.currentTime + step); e.preventDefault(); }
    else if (e.key === 'i' || e.key === 'I') setIn(media.currentTime);
    else if (e.key === 'o' || e.key === 'O') setOut(media.currentTime);
    else if (e.key === ' ') { el('Play').click(); e.preventDefault(); }
    render();
  });
  window.addEventListener('resize', () => { if (wave && state.file) drawWave(); });

  el('Go').addEventListener('click', async () => {
    const go = el('Go');
    if (go.dataset.running) { api.clipCancel(); return; }
    if (!state.file) { report('请先选择文件。', 'error'); return; }
    go.dataset.running = '1'; go.classList.add('busy'); go.querySelector('span').textContent = '取消';
    el('Progress').hidden = false; el('Progress').firstElementChild.style.width = '0%';
    report('正在导出片段…');
    const off = api.onClipProgress((p) => { el('Progress').firstElementChild.style.width = Math.round(p * 100) + '%'; });
    try {
      const output = await api.clipCut(state.file.token, state.in, state.out, el('Accurate').checked);
      report('已导出：' + output);
      const status = el('Status');
      status.insertAdjacentHTML('beforeend', ' <button class="link" type="button" data-clip-open>打开</button><button class="link" type="button" data-clip-reveal>在文件夹中显示</button>');
      status.querySelector('[data-clip-open]').onclick = () => api.openFile(output).catch((error) => toast(clean(error.message)));
      status.querySelector('[data-clip-reveal]').onclick = () => api.reveal(output).catch((error) => toast(clean(error.message)));
    } catch (error) { report(clean(error.message), 'error'); el('Progress').hidden = true; }
    finally { off(); delete go.dataset.running; go.classList.remove('busy'); go.querySelector('span').textContent = '导出片段'; }
  });
}
bindClip('videoClip', 'video');
bindClip('audioClip', 'audio');

// ---------- 试听 ----------
// 全局只有一个播放器：点另一首会切歌，再点同一首暂停
const previewAudio = new Audio();
let previewButton = null;
function resetPreview() {
  if (previewButton) { previewButton.textContent = '试听'; previewButton.classList.remove('playing'); }
  previewButton = null;
}
previewAudio.addEventListener('ended', resetPreview);
previewAudio.addEventListener('error', () => { if (previewButton) toast('这首歌暂时无法试听。'); resetPreview(); });
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-preview]');
  if (!button) return;
  if (previewButton === button) { previewAudio.pause(); resetPreview(); return; }
  previewAudio.pause(); resetPreview();
  previewButton = button;
  button.textContent = '加载中…';
  try {
    const url = await api.musicPreview(button.dataset.preview);
    if (previewButton !== button) return;
    previewAudio.src = url;
    await previewAudio.play();
    button.textContent = '暂停'; button.classList.add('playing');
  } catch (error) {
    if (previewButton === button) { toast(clean(error.message)); resetPreview(); }
  }
});
// 离开音乐页面或关闭弹窗不打断试听；切到视频工作区时停止
document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => {
  if (!b.dataset.view.startsWith('music')) { previewAudio.pause(); resetPreview(); }
}));
