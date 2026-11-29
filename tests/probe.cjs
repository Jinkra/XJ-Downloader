// Dev probe: electron tests/probe.cjs [--download] <url>...
// Parses each link with the real engines and prints the choices; --download also fetches the best choice.
const { app } = require('electron');
const path = require('node:path');

const listArg = process.argv.find((a) => a.startsWith('--list='));
const args = listArg
  ? require('node:fs').readFileSync(listArg.slice(7), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => /^https?:/.test(l))
  : process.argv.slice(2).filter((a) => !a.startsWith('--') && /^https?:/.test(a));
const doDownload = process.argv.includes('--download');
app.setPath('userData', path.join(app.getPath('temp'), 'xj-downloader-probe'));

app.on('window-all-closed', () => {}); // hidden parser windows must not end the probe
app.whenReady().then(async () => {
  const { loadSettings, saveSettings } = require('../src/settings.cjs');
  await loadSettings();
  await saveSettings({ downloadDir: path.join(app.getPath('temp'), 'xj-downloader-probe', 'out') });
  const { extractUrl, platformOf } = require('../src/platforms.cjs');
  const ytdlp = require('../src/ytdlp.cjs');
  const native = require('../src/downloader.cjs');
  const sites = { douyin: require('../src/sites/douyin.cjs'), kuaishou: require('../src/sites/kuaishou.cjs'), xiaohongshu: require('../src/sites/xiaohongshu.cjs') };
  for (const raw of args) {
    const url = extractUrl(raw);
    const platform = platformOf(url);
    const t0 = Date.now();
    try {
      const info = platform.engine === 'native' ? { ...(await sites[platform.id].parse(url)), engine: 'native' } : await ytdlp.parse(url, platform);
      console.log(JSON.stringify({ ok: true, platform: platform.id, ms: Date.now() - t0, title: info.title.slice(0, 40), author: info.author, duration: info.duration, thumb: !!info.thumbnail,
        choices: info.choices.map((c) => `${c.label} | ${c.detail} | ${c.size}${c.streams ? ' | ' + c.streams[0].urls[0].slice(0, 70) : ''}`) }, null, 1));
      if (doDownload) {
        const choice = info.choices[0];
        const dir = require('../src/settings.cjs').getSettings().downloadDir;
        let last = 0;
        const onProgress = (p) => { if (Date.now() - last > 2000) { last = Date.now(); console.log('  progress', p.phase, p.downloaded, p.total); } };
        const file = info.engine === 'ytdlp'
          ? await ytdlp.download({ url: info.url, format: choice.format, dir, platformRef: platform }, onProgress, () => {})
          : await native.download({ ...info, taskId: 'probe', dir, choice }, onProgress, () => {});
        const { statSync } = require('node:fs');
        console.log('  saved', file, statSync(file).isDirectory() ? 'dir' : statSync(file).size);
      }
    } catch (error) {
      console.log(JSON.stringify({ ok: false, platform: platform?.id, ms: Date.now() - t0, error: error.message }));
    }
  }
  app.quit();
});
