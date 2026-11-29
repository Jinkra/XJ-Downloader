// Expand an author / profile / collection page into its video links by opening it in the hidden
// window and scrolling to load more, collecting the links the page itself renders. This is generic
// (no per-platform API signing) so it keeps working when a platform changes its internals.
const { sniff } = require('./sniffer.cjs');

// How a profile/author page looks, and which links on it are videos, per platform.
const RULES = {
  douyin: { profile: /douyin\.com\/user\//, video: /douyin\.com\/(?:video|note)\/\d+/ },
  kuaishou: { profile: /kuaishou\.com\/profile\//, video: /kuaishou\.com\/(?:short-video\/[\w-]+|profile\/[\w-]+\/[\w-]+)/ },
  xiaohongshu: { profile: /xiaohongshu\.com\/user\/profile\//, video: /xiaohongshu\.com\/(?:explore|user\/profile\/[^/]+)\/[0-9a-f]{24}/ },
};

function isAuthorPage(url, platformId) {
  const rule = RULES[platformId];
  return Boolean(rule && rule.profile.test(url));
}

// Collect every link on the page that matches the platform's video pattern, after scrolling down.
const collectScript = (pattern) => `(() => {
  // Many sites scroll an inner container rather than the window: scroll every scrollable box.
  window.scrollTo(0, document.documentElement.scrollHeight);
  for (const el of document.querySelectorAll('div, main, section, ul')) {
    if (el.scrollHeight > el.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
  }
  const last = [...document.querySelectorAll('a[href]')].pop();
  if (last) last.scrollIntoView({ block: 'end' });
  const re = ${pattern.toString()};
  const seen = new Set();
  for (const a of document.querySelectorAll('a[href]')) { const h = a.href; if (re.test(h)) seen.add(h.split('#')[0]); }
  return [...seen];
})()`;

async function expandAuthor(url, platform, { onProgress } = {}) {
  const rule = RULES[platform.id];
  if (!rule) throw new Error(`${platform.name}暂不支持作者主页批量。`);
  const found = new Map(); // id -> url (keep the first full link, which carries any token)
  const idOf = (link) => (link.match(/(?:video|note|short-video|explore|profile\/[^/]+)\/([\w-]{6,})/) || [, link])[1];
  let stableRounds = 0, lastCount = 0;
  return sniff(url, {
    match: () => false,
    evaluate: collectScript(rule.video),
    timeout: 90000,
    done(_caps, links, _final, last, elapsed) {
      for (const link of links || []) { const id = idOf(link); if (!found.has(id)) found.set(id, link); }
      onProgress?.(found.size);
      if (found.size === lastCount) stableRounds++; else { stableRounds = 0; lastCount = found.size; }
      // Stop once the page stops yielding new items for a few scrolls, or on timeout.
      if (last || (found.size > 0 && stableRounds >= 8) || found.size >= 400 || (elapsed > 20000 && found.size === 0)) {
        if (!found.size) throw new Error('没有在作者主页上找到作品，可能需要先在设置 → 账号登录中登录该平台。');
        return { title: platform.name + '作者主页', entries: [...found.values()].map((link) => ({ url: link, title: '' })) };
      }
      return null;
    },
  });
}

module.exports = { isAuthorPage, expandAuthor, RULES };
