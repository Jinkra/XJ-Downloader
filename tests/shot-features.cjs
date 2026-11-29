// Feature test: cover / danmaku / H.264 transcode through the real start() + postProcess path.
module.exports = async function (win, dir, quit) {
  const { readdirSync, statSync, mkdirSync } = require('node:fs'); const path = require('node:path');
  mkdirSync(dir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (c) => win.webContents.executeJavaScript(c, true);
  const log = (...a) => console.log('[feat]', ...a);
  try {
    await wait(1500);
    await js(`xj.setSettings({ saveCover: true, saveDanmaku: true, transcodeH264: true })`);
    const links = (process.env.XJ_FEAT_LINKS || '').split('|').filter(Boolean);
    for (const link of links) {
      const info = await js(`xj.parse(${JSON.stringify(link)})`);
      const best = info.choices.find((c) => c.best) || info.choices[0];
      log('parsed', info.platform, best.label, best.codec);
      await js(`xj.download(${JSON.stringify(info.parseId)}, ${JSON.stringify(best.id)})`);
    }
    for (let i = 0; i < 600; i++) {
      await wait(1000);
      const list = await js(`xj.tasks()`);
      if (list.length && list.every((t) => ['done', 'error', 'canceled'].includes(t.status))) {
        for (const t of list) log('task', t.platform, t.status, t.codec, (t.error || '').slice(0, 120), t.file ? path.basename(t.file) : '');
        break;
      }
      if (i % 30 === 0) log('waiting', list.map((t) => `${t.platform}:${t.status}/${t.phase}`).join(' '));
    }
    const settings = await js(`xj.getSettings()`);
    for (const f of readdirSync(settings.downloadDir)) log('file', f, statSync(path.join(settings.downloadDir, f)).size);
  } catch (e) { log('error', e.message); }
  quit();
};
