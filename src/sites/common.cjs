// Shared helpers for the native extractors.
const { resolutionLabel } = require('../quality.cjs');

// Depth-first search for the first object that satisfies test(), guarding against cycles.
function findDeep(root, test, limit = 200000) {
  const seen = new Set();
  const stack = [root];
  let steps = 0;
  while (stack.length && steps++ < limit) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    try { if (test(node)) return node; } catch {}
    for (const value of Array.isArray(node) ? node : Object.values(node)) if (value && typeof value === 'object') stack.push(value);
  }
  return null;
}

const https = (u) => (typeof u === 'string' ? u.replace(/^http:\/\//, 'https://').replace(/^\/\//, 'https://') : '');
const uniq = (list) => [...new Set(list.filter(Boolean).map(https))];

function codecLabel({ h265, av1, codec } = {}) {
  if (av1) return 'AV1';
  if (h265) return 'H.265';
  if (codec) return String(codec).toUpperCase().replace('AVC', 'H.264').replace('HEVC', 'H.265');
  return 'H.264';
}

// Sort video variants best first: resolution, then codec preference, then bitrate and size.
const RANK = { compatible: { 'H.264': 0, 'H.265': 1, AV1: 3 }, efficient: { AV1: 0, 'H.265': 2, 'H.264': 3 } };
const byQuality = (mode) => (a, b) => (b.height * b.width) - (a.height * a.width)
  || (RANK[mode][codecLabel(a)] ?? 9) - (RANK[mode][codecLabel(b)] ?? 9)
  || (b.bitrate || 0) - (a.bitrate || 0) || (b.size || 0) - (a.size || 0);

// Build user-facing choices from a list of { urls, width, height, bitrate, size, h265, av1, label? } variants.
function videoChoices(variants, headers, { extraFirst = [] } = {}) {
  // A URL listed twice keeps the entry with real dimensions (the bitrate list), not the guessed one.
  const seenUrl = new Set();
  const valid = variants.filter((v) => v.urls && v.urls.length).sort((a, b) => (b.trusted ? 1 : 0) - (a.trusted ? 1 : 0))
    .filter((v) => { const k = v.urls[0].split('?')[0]; if (seenUrl.has(k)) return false; seenUrl.add(k); return true; })
    .sort(byQuality(require('../settings.cjs').getSettings().codecMode || 'compatible'));
  const choices = [...extraFirst];
  const seen = new Set(choices.map((c) => c.key));
  for (const v of valid) {
    const short = Math.min(v.width || 0, v.height || 0) || v.height || 0;
    const key = `${short}-${codecLabel(v)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push({
      id: 'v' + choices.length, key, height: short,
      label: (choices.length === 0 ? '原画 · ' : '') + (resolutionLabel(v.width, v.height) || '默认画质'),
      detail: [codecLabel(v), v.bitrate ? `${Math.round(v.bitrate / 1000)} kbps` : '', v.note].filter(Boolean).join(' · '),
      size: v.size || 0, best: choices.length === 0, codec: codecLabel(v),
      streams: [{ kind: 'av', urls: v.urls, ext: 'mp4' }], headers,
    });
  }
  // Keep at most one H.264 variant among the top options for old players.
  return choices.slice(0, 7);
}

function imageChoice(urls, headers) {
  if (!urls.length) return null;
  return { id: 'images', label: `全部图片 · ${urls.length} 张`, detail: '原图', size: 0, images: true,
    streams: urls.map((u, i) => ({ kind: 'image', urls: Array.isArray(u) ? u : [u], ext: 'jpg', index: i + 1 })), headers };
}

module.exports = { findDeep, https, uniq, videoChoices, imageChoice, codecLabel };
