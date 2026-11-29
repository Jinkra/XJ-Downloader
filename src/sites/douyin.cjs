// 抖音：open the video page in the hidden window and read the aweme detail it loads.
const { sniff, resolveRedirect } = require('./sniffer.cjs');
const { findDeep, uniq, videoChoices, imageChoice } = require('./common.cjs');

const HEADERS = { Referer: 'https://www.douyin.com/' };

function idFrom(url) {
  const m = url.match(/(?:video|note|slides)\/(\d{8,})/) || url.match(/[?&](?:modal_id|aweme_id|vid)=(\d{8,})/) || url.match(/share\/(?:video|note|slides)\/(\d{8,})/);
  return m ? m[1] : '';
}

// The page script reads the server-rendered data, if any, so we do not depend on a single source.
const EVALUATE = `(() => {
  const el = document.getElementById('RENDER_DATA');
  if (el) { try { return JSON.parse(decodeURIComponent(el.textContent)); } catch (e) {} }
  if (window._ROUTER_DATA) return window._ROUTER_DATA;
  return null;
})()`;

const isAweme = (id) => (o) => String(o.aweme_id || o.awemeId || '') === id && (o.video || o.images);

function normalise(aweme) {
  const v = aweme.video || {};
  const variants = [];
  for (const b of v.bit_rate || v.bitRateList || []) {
    const addr = b.play_addr || b.playAddr || {};
    const list = Array.isArray(addr) ? addr.map((a) => a.src) : addr.url_list;
    variants.push({
      urls: uniq(list || []), width: addr.width || b.width || 0, height: addr.height || b.height || 0,
      bitrate: b.bit_rate || b.bitRate || 0, size: addr.data_size || b.dataSize || 0,
      h265: Boolean(b.is_h265 || b.isH265 || b.is_bytevc1 || b.isBytevc1), trusted: true,
    });
  }
  const main = v.play_addr || v.playAddr;
  if (main) {
    const list = Array.isArray(main) ? main.map((a) => a.src) : main.url_list;
    // play_addr carries no dimensions of its own; the video's size is only a guess for it.
    variants.push({ urls: uniq((list || []).map((u) => u.replace('/playwm/', '/play/'))), width: main.width || (variants.length ? 0 : v.width) || 0,
      height: main.height || (variants.length ? 0 : v.height) || 0, bitrate: 0, size: main.data_size || 0 });
  }
  const choices = videoChoices(variants, HEADERS);
  const images = (aweme.images || []).map((img) => {
    const list = img.url_list || img.urlList || [];
    return uniq([...list].reverse());
  }).filter((l) => l.length);
  const imgChoice = imageChoice(images, HEADERS);
  if (imgChoice && (!choices.length || aweme.images?.length)) choices.unshift(imgChoice);
  if (!choices.length) throw new Error('没有找到可下载的视频地址。');
  const cover = v.origin_cover || v.cover || v.originCover || {};
  const coverUrl = (cover.url_list || [])[0] || (typeof cover === 'string' ? cover : '') || '';
  return {
    id: aweme.aweme_id || aweme.awemeId, title: (aweme.desc || '抖音作品').trim(), author: aweme.author?.nickname || aweme.authorInfo?.nickname || '',
    duration: Math.round((v.duration || aweme.duration || 0) / 1000), thumbnail: coverUrl.replace(/^\/\//, 'https://'), choices,
  };
}

async function parse(url, { onChallenge } = {}) {
  let id = idFrom(url);
  if (!id) id = idFrom(await resolveRedirect(url));
  if (!id) throw new Error('无法识别抖音作品 ID，请复制作品的分享链接。');
  const test = isAweme(id);
  return sniff(`https://www.douyin.com/video/${id}`, {
    match: (u) => /\/aweme\/v1\/web\/aweme\/detail|\/aweme\/v1\/web\/aweme\/post|\/aweme\/detail/.test(u),
    evaluate: EVALUATE,
    onChallenge,
    // 抖音 shows its slider in the page; the detail request then returns an empty body until it is solved.
    challenge: (u, captures) => (/verify|captcha/.test(u) || captures.some((c) => c.json?.filter_detail?.filter_reason === 'verify_check') ? '抖音需要验证：请在此窗口完成验证，完成后自动继续' : null),
    done(captures, evaluated, _final, last) {
      for (const c of captures) {
        if (c.json?.status_code && c.json.status_code !== 0 && !c.json.aweme_detail) continue;
        if (c.json?.aweme_detail === null && last) throw new Error('作品不存在、已删除或仅作者可见。');
        const found = c.json?.aweme_detail && test(c.json.aweme_detail) ? c.json.aweme_detail : findDeep(c.json, test);
        if (found) return normalise(found);
      }
      const ssr = evaluated && findDeep(evaluated, test);
      if (ssr) return normalise(ssr);
      return null;
    },
  }).then((info) => ({ ...info, url: `https://www.douyin.com/video/${id}` }));
}

module.exports = { parse, idFrom };
