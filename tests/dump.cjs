// Dev helper: electron tests/dump.cjs <url> — prints what the hidden window sees.
const { app } = require('electron');
const path = require('node:path');
app.setPath('userData', path.join(app.getPath('temp'), 'xj-downloader-probe'));
app.on('window-all-closed', () => {});
const url = process.argv.find((a) => /^https?:/.test(a)) || require('node:fs').readFileSync(process.argv.find((a) => a.startsWith('--file=')).slice(7), 'utf8').trim();
const evalFile = process.argv.find((a) => a.startsWith('--eval-file='));
const evaluate = (evalFile && require('node:fs').readFileSync(evalFile.slice(12), 'utf8')) || process.env.XJ_EVAL || '({ href: location.href, title: document.title, keys: Object.keys(window.__INITIAL_STATE__ || window.__APOLLO_STATE__ || {}) })';
app.whenReady().then(async () => {
  const { sniff } = require('../src/sites/sniffer.cjs');
  await sniff(url, { match: (u) => /graphql|api\/sns|aweme/.test(u), evaluate, timeout: 15000, ...(process.env.XJ_UA ? { userAgent: process.env.XJ_UA } : {}),
    done: (caps, ev, finalUrl, last) => {
      if (!last) return null;
      console.log('FINAL', finalUrl);
      console.log('EVAL', JSON.stringify(ev).slice(0, 3000));
      for (const c of caps) console.log('CAP', c.url.slice(0, 120), JSON.stringify(c.json).slice(0, 1500));
      return true;
    } }).catch((e) => console.log('ERR', e.message));
  app.quit();
});
