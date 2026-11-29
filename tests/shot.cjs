// UI smoke test, loaded only with XJ_TEST=1 XJ_SHOT=<dir> [XJ_SHOT_URL=<link>]:
// parses a link through the real UI, starts the download, and saves screenshots along the way.
const { writeFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');

module.exports = async function shot(win, dir, quit) {
  mkdirSync(dir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const save = async (name) => writeFileSync(path.join(dir, name + '.png'), (await win.webContents.capturePage()).toPNG());
  const log = (...a) => console.log('[shot]', ...a);
  try {
    await wait(1500);
    if (process.env.XJ_SHOT_BATCH) {
      // Batch mode: fill the batch page with the links from the file and run it.
      const links = require('node:fs').readFileSync(process.env.XJ_SHOT_BATCH, 'utf8');
      await js(`document.querySelector('.nav-item[data-view=batch]').click()`);
      await js(`document.getElementById('batchText').value = ${JSON.stringify(links)}; document.getElementById('batchText').dispatchEvent(new Event('input')); document.getElementById('batchQuality').value = '1080';`);
      await wait(500);
      await save('7-batch-input');
      await js(`document.getElementById('batchStart').click()`);
      await wait(2500);
      await save('8-batch-running');
      for (let i = 0; i < 70 && await js('batch.running > 0'); i++) await wait(1000);
      log('batch', await js(`batch.items.map((i) => i.state + ' ' + (i.note || '') + ' ' + i.url).join('\\n')`));
      await save('9-batch-done');
      await wait(4000);
      await js(`document.querySelector('.nav-item[data-view=tasks]').click()`);
      await wait(1000);
      await save('10-batch-tasks');
      return quit();
    }
    await save('1-home');
    const link = process.env.XJ_SHOT_URL || 'https://www.bilibili.com/video/BV1uF7BzUE9j';
    await js(`document.getElementById('url').value = ${JSON.stringify(link)}; document.getElementById('url').dispatchEvent(new Event('input'));`);
    // No submit: typing a link should start parsing by itself.
    await wait(1600);
    await save('1b-parsing');
    for (let i = 0; i < 60 && await js(`document.getElementById('result').hidden && !document.getElementById('parseStatus').classList.contains('error')`); i++) await wait(1000);
    log('status', await js(`document.getElementById('parseStatus').textContent`));
    await save('2-parsed');
    await js(`document.getElementById('downloadBtn').click()`);
    for (let i = 0; i < 120; i++) {
      await wait(1000);
      const state = await js(`(document.querySelector('.task')?.className || '') + ' | ' + (document.querySelector('.task .state')?.textContent || '')`);
      if (i === 4) await save('3-downloading');
      if (/ (done|error|canceled) /.test(state + ' ')) { log('task', state); break; }
    }
    await save('4-finished');
    for (const view of ['tasks', 'accounts', 'settings']) {
      await js(`document.querySelector('.nav-item[data-view=${view}]').click()`);
      await wait(1200);
      await save('5-' + view);
    }
    await js(`showUpdate({ version: '1.1.0', current: '1.0.0', size: 180000000, installable: true, notes: '- 示例：新增批量下载\\n- 示例：修复若干问题' })`);
    await wait(800);
    await save('6-update');
  } catch (error) { log('error', error.message); }
  quit();
};
