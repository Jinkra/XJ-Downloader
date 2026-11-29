module.exports = async function (win, dir, quit) {
  const { writeFileSync, mkdirSync } = require('node:fs'); const path = require('node:path');
  mkdirSync(dir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(1500);
  await win.webContents.executeJavaScript(`document.querySelector('.nav-item[data-view=settings]').click()`, true);
  await wait(1500);
  writeFileSync(path.join(dir, 'settings.png'), (await win.webContents.capturePage()).toPNG());
  quit();
};
