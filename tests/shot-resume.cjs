// Restart-recovery test. Phase A: start a download, quit part-way. Phase B: relaunch, expect auto-resume.
module.exports = async function (win, dir, quit) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (c) => win.webContents.executeJavaScript(c, true);
  const log = (...a) => console.log('[resume]', ...a);
  const phase = process.env.XJ_RESUME_PHASE;
  try {
    await wait(1500);
    if (phase === 'A') {
      await js(`xj.setSettings({ autoResume: true, saveCover: false, saveDanmaku: false, transcodeH264: false })`);
      const info = await js(`xj.parse(${JSON.stringify(process.env.XJ_RESUME_URL)})`);
      const best = info.choices.find((c) => c.best) || info.choices[0];
      await js(`xj.download(${JSON.stringify(info.parseId)}, ${JSON.stringify(best.id)})`);
      for (let i = 0; i < 120; i++) {
        await wait(250);
        const [t] = await js(`xj.tasks()`);
        if (t && t.downloaded > 0 && t.total && t.downloaded / t.total > 0.15) { log('A interrupt at', t.downloaded, '/', t.total, t.status); break; }
      }
      log('A quitting');
      return quit();
    }
    // Phase B: the paused task should already be queued again by auto-resume.
    let first = 0;
    for (let i = 0; i < 300; i++) {
      await wait(500);
      const [t] = await js(`xj.tasks()`);
      if (!t) continue;
      if (!first && t.status === 'running' && t.downloaded > 0) { first = t.downloaded; log('B first progress', first, '/', t.total); }
      if (['done', 'error'].includes(t.status)) { log('B final', t.status, (t.error || '').slice(0, 100), t.file ? 'file ok' : 'no file'); break; }
      if (i === 0) log('B initial status', t.status);
    }
  } catch (e) { log('error', e.message); }
  quit();
};
