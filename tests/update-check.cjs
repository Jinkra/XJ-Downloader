// electron tests/update-check.cjs — route speed test, silent engine check, app update check.
const { app } = require('electron');
const path = require('node:path');
app.setPath('userData', path.join(app.getPath('temp'), 'xj-downloader-probe'));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  await require('../src/settings.cjs').loadSettings();
  const { survey } = require('../src/update-net.cjs');
  const speeds = await survey('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe', 23 * 1024 * 1024);
  for (const s of speeds) console.log('[upd] line', s.line, s.speed ? (s.speed / 1024 / 1024).toFixed(2) + ' MB/s' : '不可用');
  if (process.argv.includes('--download')) {
    const { downloadVerified, readText } = require('../src/update-net.cjs');
    const sums = await readText('https://gh.dpik.top/https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS');
    const sha256 = sums.split('\n').find((l) => /\syt-dlp\.exe\s*$/.test(l)).split(/\s+/)[0];
    const file = path.join(app.getPath('temp'), 'xj-dl-test.exe');
    const t0 = Date.now();
    const r = await downloadVerified('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe', { sha256, size: 0 }, file,
      (p) => { if (p.stage !== 'download') console.log('[upd] stage', p.stage, p.line || ''); }).catch((e) => ({ error: e.message }));
    console.log('[upd] download', JSON.stringify(r), ((Date.now() - t0) / 1000).toFixed(1) + 's');
    require('node:fs').rmSync(file, { force: true });
  }
  const engine = require('../src/engine-update.cjs');
  engine.onStatus((st) => console.log('[upd] engine', st.state, st.message));
  await engine.run();
  const result = await require('../src/app-update.cjs').check().catch((e) => ({ error: e.message }));
  console.log('[upd] app', JSON.stringify(result));
  app.quit();
});
