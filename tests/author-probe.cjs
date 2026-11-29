// electron tests/author-probe.cjs <author page url> — expand an author page into video links.
const { app } = require('electron');
const path = require('node:path');
app.setPath('userData', path.join(app.getPath('temp'), 'xj-downloader-probe'));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  await require('../src/settings.cjs').loadSettings();
  const { platformOf } = require('../src/platforms.cjs');
  const author = require('../src/sites/author.cjs');
  const url = process.argv.find((a) => /^https?:/.test(a));
  const platform = platformOf(url);
  const t0 = Date.now();
  try {
    const r = await author.expandAuthor(url, platform, { onProgress: (n) => process.stdout.write(`[author] found ${n}\n`) });
    console.log('[author] done', ((Date.now() - t0) / 1000).toFixed(1) + 's', 'entries=' + r.entries.length);
    r.entries.slice(0, 5).forEach((e) => console.log('[author] ', e.url));
  } catch (e) { console.log('[author] error', e.message); }
  app.quit();
});
