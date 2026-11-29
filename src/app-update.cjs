// Checks GitHub Releases for a newer 小金下载器 and installs it only when the user agrees.
// Only manifests signed with the release key are trusted; mirrors merely carry the bytes.
const { app, shell } = require('electron');
const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { REPO, manifestName, releaseFilename, verifiedManifest } = require('./update-manifest.cjs');
const { readText, viaAllLines, downloadVerified, compareVersions } = require('./update-net.cjs');
const { version: current } = require('../package.json');

const RELEASES = `https://github.com/${REPO}/releases`;
let latest = null;
let busy = false;

async function readManifest(githubUrl) {
  const results = await Promise.allSettled(viaAllLines(githubUrl, (url) => readText(url, { limit: 64 * 1024 }).then((t) => verifiedManifest(JSON.parse(t)))));
  return results.filter((r) => r.status === 'fulfilled').map((r) => r.value.value);
}

async function check() {
  const [official, manifests] = await Promise.all([
    readText(`https://api.github.com/repos/${REPO}/releases/latest`, { officialOnly: true, timeout: 7000 })
      .then((t) => JSON.parse(t)).catch((error) => ({ missing: /HTTP 404/.test(error.message) })),
    readManifest(`${RELEASES}/latest/download/${manifestName}`),
  ]);
  manifests.sort((a, b) => compareVersions(b.version, a.version));
  let best = manifests[0] || null;
  const officialVersion = typeof official?.tag_name === 'string' ? official.tag_name.replace(/^v/, '') : '';
  // Mirrors may cache /latest; when GitHub reports something newer, read that version's manifest.
  if (officialVersion && !official.draft && !official.prerelease && (!best || compareVersions(officialVersion, best.version) > 0)) {
    const exact = (await readManifest(`${RELEASES}/download/v${officialVersion}/${manifestName}`)).find((m) => m.version === officialVersion);
    if (exact) best = exact;
  }
  if (!best && official.missing) return null; // nothing published yet
  if (!best && !official.tag_name) throw new Error('无法连接 GitHub 和加速线路，请检查网络后重试。');
  latest = best && compareVersions(best.version, current) > 0 ? best : null;
  return latest ? { version: latest.version, notes: latest.notes, size: latest.size, current, installable: Boolean(installDir()) } : null;
}

// Only a copy installed by the setup wizard (uninstaller beside it) can update itself.
function installDir() {
  if (!app.isPackaged) return '';
  const dir = path.dirname(app.getPath('exe'));
  return existsSync(path.join(dir, 'Uninstall 小金下载器.exe')) ? dir : '';
}

async function install(report) {
  if (busy) throw new Error('正在下载更新。');
  if (!latest) throw new Error('请先检查更新。');
  const dir = installDir();
  if (!dir) { await shell.openExternal(`${RELEASES}/latest`); throw new Error('当前不是安装版，已打开发布页，请手动下载新版安装包。'); }
  busy = true;
  const folder = await mkdtemp(path.join(os.tmpdir(), 'xj-downloader-update-'));
  try {
    const setup = path.join(folder, releaseFilename(latest.version));
    await downloadVerified(`${RELEASES}/download/v${latest.version}/${releaseFilename(latest.version)}`, latest, setup, report);
    report({ stage: 'install', received: latest.size, total: latest.size, speed: 0 });
    // A small PowerShell script waits for this process to exit, runs the silent update, then reopens the app.
    const script = path.join(folder, 'apply.ps1');
    const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
    // The BOM makes Windows PowerShell 5 read the Chinese paths as UTF-8.
    await writeFile(script, '\ufeff' + [
      `Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue`,
      `$env:JINKRA_SETUP_DIRECTORY = ${q(dir)}`,
      `$p = Start-Process -FilePath ${q(setup)} -ArgumentList '--update' -Wait -PassThru`,
      `Start-Process -FilePath ${q(path.join(dir, '小金下载器.exe'))}`,
      `Start-Sleep -Seconds 3`,
      `Remove-Item -LiteralPath ${q(folder)} -Recurse -Force -ErrorAction SilentlyContinue`,
    ].join('\r\n') + '\r\n', 'utf8');
    spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script],
      { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    setTimeout(() => app.exit(0), 600);
  } catch (error) {
    busy = false;
    await rm(folder, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

module.exports = { check, install, current, releasesUrl: RELEASES };
