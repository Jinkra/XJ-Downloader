// 快手：read the photo object from the page's Apollo state or its GraphQL response.
const { sniff, resolveRedirect } = require('./sniffer.cjs');
const { findDeep, uniq, videoChoices, imageChoice } = require('./common.cjs');

const HEADERS = { Referer: 'https://www.kuaishou.com/' };

function idFrom(url) {
  const m = url.match(/short-video\/([\w-]{6,})/) || url.match(/fw\/(?:photo|long-video)\/([\w-]{6,})/) || url.match(/photo\/(?:\d+\/)?([\w-]{6,})/) || url.match(/[?&]photoId=([\w-]{6,})/);
  return m ? m[1] : '';
}

// The page keeps Apollo's normalised cache: objects point at each other with {type:'id', id}.
// Resolve those references in the page so the photo arrives with its full bitrate manifests.
const evaluateFor = (id) => `(() => {
  const s = window.__APOLLO_STATE__;
  const c = s && (s.defaultClient || s);
  if (!c) return null;
  const seen = new Set();
  const deref = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 12) return v;
    if (v.type === 'id' && typeof v.id === 'string' && c[v.id]) { if (seen.has(v.id)) return null; seen.add(v.id); const r = deref(c[v.id], depth + 1); seen.delete(v.id); return r; }
    if (v.type === 'json' && v.json) return v.json;
    if (Array.isArray(v)) return v.map((x) => deref(x, depth + 1));
    const o = {}; for (const k of Object.keys(v)) o[k] = deref(v[k], depth + 1); return o;
  };
  const key = Object.keys(c).find((k) => k === 'VisionVideoDetailPhoto:' + ${JSON.stringify(id)}) || Object.keys(c).find((k) => /Photo:/.test(k) && k.endsWith(${JSON.stringify(id)}));
  const author = Object.keys(c).filter((k) => /VisionVideoDetailAuthor:/.test(k)).map((k) => c[k])[0];
  return key ? { photo: deref(c[key], 0), author: author && author.name } : null;
})()`;

const isPhoto = (id) => (o) => (o.id === id || o.photoId === id) && (o.photoUrl || o.manifest || o.mainMvUrls || o.photoH265Url || o.atlas || o.ext_params);

function unwrap(value) {
  if (value && value.type === 'json' && value.json) return value.json;
  return value;
}

function normalise(photo, apollo) {
  const variants = [];
  // manifest holds the H.264 ladder, manifestH265 the HEVC one; offer both.
  for (const [manifest, hevc] of [[unwrap(photo.manifest), false], [unwrap(photo.manifestH265), true]]) {
    for (const set of manifest?.adaptationSet || []) {
      for (const r of set.representation || []) {
        if (!r || !r.url) continue;
        variants.push({ urls: uniq([r.url, ...(r.backupUrl || [])]), width: r.width || 0, height: r.height || 0,
          bitrate: (r.avgBitrate || r.maxBitrate || 0) * 1000, size: r.fileSize || 0, trusted: true,
          h265: hevc || /hevc|hvc|265/i.test(r.codecs || set.codecs || ''), note: r.qualityLabel || '' });
      }
    }
  }
  const fallback = [photo.photoUrl, photo.photoH265Url, ...(photo.mainMvUrls || []).map((m) => m.url)].filter(Boolean);
  if (fallback.length) variants.push({ urls: uniq(fallback), width: photo.width || 0, height: photo.height || 0, bitrate: 0, size: 0 });
  const choices = videoChoices(variants, HEADERS);
  const atlas = photo.ext_params?.atlas || photo.atlas;
  if (atlas?.list?.length) {
    const cdn = (atlas.cdn || atlas.cdnList?.[0]?.cdn || '');
    const imgs = atlas.list.map((p) => [`https://${cdn}${p}`]);
    const c = imageChoice(imgs, HEADERS);
    if (c) choices.unshift(c);
  }
  if (!choices.length) throw new Error('没有找到可下载的视频地址。');
  let author = photo.userName || apollo?.author || '';
  if (!author && apollo) {
    const authorObj = findDeep(apollo, (o) => o.__typename === 'VisionVideoDetailAuthor' || (o.name && o.id && o.headerUrl));
    author = authorObj?.name || '';
  }
  return {
    id: photo.id || photo.photoId, title: (photo.caption || '快手作品').trim(), author,
    duration: Math.round((photo.duration || 0) / 1000), thumbnail: photo.coverUrl || photo.webpCoverUrls?.[0]?.url || '', choices,
  };
}

async function parse(url, { onChallenge } = {}) {
  let id = idFrom(url);
  if (!id) id = idFrom(await resolveRedirect(url));
  if (!id) throw new Error('无法识别快手作品 ID，请复制作品的分享链接。');
  const test = isPhoto(id);
  return sniff(`https://www.kuaishou.com/short-video/${id}`, {
    match: (u) => /\/graphql|\/rest\/v\/photo|\/rest\/wd\/photo/.test(u),
    evaluate: evaluateFor(id),
    onChallenge,
    challenge: (_u, captures) => (captures.some((c) => c.json?.data?.captcha || /Need captcha/.test(JSON.stringify(c.json?.errors || ''))) ? '快手需要验证：请在此窗口完成滑块验证，完成后自动继续' : null),
    done(captures, evaluated, _final, last, elapsed, waitingUser) {
      // The detail response carries the multi-bitrate manifest; feed entries only carry one URL.
      for (const c of captures) {
        const detail = c.json?.data?.visionVideoDetail?.photo;
        if (detail && test(detail)) return normalise(detail, evaluated);
      }
      const ssr = evaluated?.photo;
      if (ssr && test(ssr) && (ssr.manifest?.adaptationSet || ssr.manifestH265?.adaptationSet)) return normalise(ssr, evaluated);
      // Without a captcha, settle for the single feed URL after a while; with one, wait for the user.
      if (last || (elapsed > 9000 && !waitingUser)) {
        for (const source of [...captures.map((c) => c.json), evaluated]) {
          const found = source && findDeep(source, test);
          if (found) return normalise(found, evaluated);
        }
      }
      return null;
    },
  }).then((info) => ({ ...info, url: `https://www.kuaishou.com/short-video/${id}` }));
}

module.exports = { parse, idFrom };
