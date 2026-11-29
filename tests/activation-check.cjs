// electron tests/activation-check.cjs — checks the activation code and screenshots the activation page.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const { writeFileSync, rmSync } = require('node:fs');
const dir = path.join(app.getPath('temp'), 'xj-activation-test');
rmSync(dir, { recursive: true, force: true });
app.setPath('userData', dir);
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const { activate, activationState, loadActivation } = require('../src/activation.cjs');
  await loadActivation();
  console.log('[act] initial', JSON.stringify(activationState()));
  try { await activate('wrongcode'); console.log('[act] wrong code ACCEPTED (bad)'); } catch (e) { console.log('[act] wrong code rejected:', e.message); }
  await activate('xjxzq111');
  console.log('[act] after code', JSON.stringify(activationState()));
  const win = new BrowserWindow({ width: 1000, height: 700, show: false, webPreferences: { preload: path.join(__dirname, '..', 'src', 'activation-preload.cjs'), sandbox: true } });
  const { ipcMain } = require('electron');
  ipcMain.handle('activation:state', () => ({ version: require('../package.json').version, active: false }));
  await win.loadFile(path.join(__dirname, '..', 'src', 'ui', 'activation.html'));
  await new Promise((r) => setTimeout(r, 1200));
  writeFileSync(path.join(__dirname, 'shots', '0-activation.png'), (await win.webContents.capturePage()).toPNG());
  app.quit();
});
