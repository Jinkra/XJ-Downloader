// 小红书：read the note from __INITIAL_STATE__ or the feed API; prefer the original upload file.
const { sniff, resolveRedirect } = require('./sniffer.cjs');
const { findDeep, uniq, videoChoices, imageChoice } = require('./common.cjs');

const HEADERS = { Referer: 'https://www.xiaohongshu.com/' };

function idFrom(url) {
  const m = url.match(/(?:explore|discovery\/item|item|note)\/([0-9a-f]{24})/i) || url.match(/[?&]noteId=([0-9a-f]{24})/i);
  return m ? m[1] : '';
}

const EVALUATE = `(() => {
  const s = window.__INITIAL_STATE__;
  if (!s || !s.note) return null;
  try { return JSON.parse(JSON.stringify(s.note, (k, v) => (v === undefined ? null : v))); } catch (e) { return null; }
})()`;

const isNote = (id) => (o) => (o.noteId === id || o.note_id === id || o.id === id) && (o.video || o.imageList || o.image_list || o.type);

function normalise(note) {
  const video = note.video;
  const choices = [];
  if (video) {
    const variants = [];
    const stream = video.media?.stream || {};
    for (const [codec, list] of Object.entries(stream)) {
      for (const s of list || []) {
        variants.push({ urls: uniq([s.masterUrl || s.master_url, ...(s.backupUrls || s.backup_urls || [])]),
          width: s.width || 0, height: s.height || 0, bitrate: s.videoBitrate || s.video_bitrate || s.avgBitrate || 0,
          size: s.size || 0, h265: codec === 'h265', av1: codec === 'av1', codec: codec === 'h266' ? 'H.266' : '' });
      }
    }
    const key = video.consumer?.originVideoKey || video.consumer?.origin_video_key;
    const extra = key ? [{
      id: 'origin', key: 'origin', best: true, label: '原画 · 作者上传的原始文件', detail: '未经平台转码', size: 0, height: 99999,
      streams: [{ kind: 'av', urls: [`https://sns-video-bd.xhscdn.com/${key}`, `https://sns-video-hw.xhscdn.com/${key}`, `https://sns-video-al.xhscdn.com/${key}`], ext: 'mp4' }],
      headers: HEADERS,
    }] : [];
    const list = videoChoices(variants, HEADERS, { extraFirst: extra });
    if (extra.length) list.forEach((c, i) => { if (i > 0) { c.best = false; c.label = c.label.replace(/^原画 · /, ''); } });
    choices.push(...list);
  } else {
    const images = (note.imageList || note.image_list || []).map((img) => {
      const base = img.urlDefault || img.url_default || img.url || img.infoList?.slice(-1)[0]?.url || '';
      // The token after the last slash (before "!") addresses the original image on the CDN.
      const token = (base.split('/').pop() || '').split('!')[0];
      return uniq([token && `https://ci.xiaohongshu.com/${token}?imageView2/format/jpg`, base]);
    }).filter((l) => l.length);
    const c = imageChoice(images, HEADERS);
    if (c) choices.push(c);
  }
  if (!choices.length) throw new Error('没有找到可下载的内容。');
  const cover = (note.imageList || note.image_list || [])[0];
  return {
    id: note.noteId || note.note_id || note.id, title: (note.title || note.desc || '小红书笔记').trim().slice(0, 200),
    author: note.user?.nickname || note.user?.nickName || '', duration: video?.capa?.duration || 0,
    thumbnail: cover?.urlDefault || cover?.url_default || '', choices,
  };
}

async function parse(url, { onChallenge } = {}) {
  let target = url;
  if (/xhslink\.com/i.test(url)) target = await resolveRedirect(url);
  const id = idFrom(target);
  if (!id) throw new Error('无法识别小红书笔记 ID，请复制笔记的分享链接（需包含 xsec_token）。');
  if (!/xsec_token=/.test(target)) target = `https://www.xiaohongshu.com/explore/${id}`;
  const test = isNote(id);
  return sniff(target, {
    match: (u) => /\/api\/sns\/web\/v1\/feed/.test(u),
    evaluate: EVALUATE,
    onChallenge,
    challenge: (u) => (/\/website-login\/captcha/.test(u) ? '小红书需要验证：请在此窗口完成验证，完成后自动继续'
      : /xiaohongshu\.com\/login/.test(u) ? '小红书需要登录：请在此窗口扫码登录，登录后自动继续' : null),
    done(captures, evaluated, finalUrl, last) {
      for (const c of captures) {
        const card = c.json?.data?.items?.[0]?.note_card;
        if (card) return normalise({ ...card, note_id: id });
      }
      const detail = evaluated?.noteDetailMap?.[id]?.note;
      if (detail && (detail.video || detail.imageList?.length)) return normalise(detail);
      const found = evaluated && findDeep(evaluated, test);
      if (found && (found.video || found.imageList?.length)) return normalise(found);
      if (last && /404|login|website-login/.test(finalUrl)) throw new Error('笔记打不开：可能需要登录小红书，或链接缺少 xsec_token（请复制 App 里的分享链接）。');
      return null;
    },
  }).then((info) => ({ ...info, url: target }));
}

module.exports = { parse, idFrom };
