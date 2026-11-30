const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

test('新版设置兼容旧文件，并行修改会保存且代理应用到两个会话', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'xj-settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'settings.json');
  await writeFile(settingsPath, JSON.stringify({ musicOutput: 'mp3', downloadDir: dir }));

  const proxies = { app: [], sites: [] };
  const electron = require.resolve('electron');
  require(electron);
  require.cache[electron].exports = {
    app: { getPath: () => dir },
    session: {
      defaultSession: { async setProxy(config) { proxies.app.push(config); } },
      fromPartition: () => ({ async setProxy(config) { proxies.sites.push(config); } }),
    },
  };
  const { loadSettings, saveSettings, getSettings } = require('../src/settings.cjs');
  await loadSettings();
  assert.equal(getSettings().musicOutput, 'mp3');
  assert.equal(getSettings().musicSearchPlatform, 'all');
  await Promise.all([
    saveSettings({ musicSearchPlatform: 'qq' }),
    saveSettings({ saveLyrics: false }),
    saveSettings({ proxyMode: 'none' }),
  ]);
  const saved = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(saved.musicSearchPlatform, 'qq');
  assert.equal(saved.saveLyrics, false);
  assert.equal(saved.proxyMode, 'none');
  assert.deepEqual(proxies, { app: [{ mode: 'system' }, { mode: 'direct' }], sites: [{ mode: 'system' }, { mode: 'direct' }] });
});
