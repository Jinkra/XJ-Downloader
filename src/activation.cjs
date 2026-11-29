const { app, safeStorage } = require('electron');
const { createHmac, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const { mkdir, readFile, rename, rm, writeFile } = require('node:fs/promises');
const path = require('node:path');

const { version } = require('../package.json');
// scrypt(code) of the correct activation code; comparing against it reveals nothing about the code.
const keyDigest = Buffer.from('72afb300e41430a8a8743230b074baf204c225cadbe1643ab32ecac7b42e8409', 'hex');
// Raised cost makes an offline guess of the code slower (the source only exposes the digest, not the code).
const scryptParams = { N: 1 << 16, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const derive = promisify(scrypt);
let active = false;
let attempt;
let failures = 0;
let waitUntil = 0;
let machineId = '';
const marker = () => path.join(app.getPath('userData'), 'activation.dat');
const attemptsFile = () => path.join(app.getPath('userData'), 'activation-attempts.dat');
const cooldown = 60_000;

// A value stable on this computer but not on another, so a copied activation file is rejected elsewhere.
function computeMachineId() {
  let raw = '';
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { windowsHide: true, timeout: 4000 }).toString();
      raw = (out.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i) || [])[1] || '';
    } catch {}
  }
  const mac = Object.values(os.networkInterfaces()).flat().find((n) => n && !n.internal && n.mac && n.mac !== '00:00:00:00:00:00');
  raw = raw || (mac ? mac.mac : '') || os.hostname();
  return createHmac('sha256', 'Jinkra/downloader/machine/v1').update(raw).digest('hex');
}

// The stored receipt proves the code was verified AND ties the activation to this machine and version.
// An attacker reading the source can compute this too, but DPAPI below is what blocks a forged file.
function receiptFor(id) {
  return createHmac('sha256', keyDigest).update(`Jinkra/downloader/activation/${version}/${id}`).digest('hex');
}

// Constant-time compare that tolerates any stored value, including an old-format receipt of a
// different length (timingSafeEqual itself throws when the lengths differ).
function sameSecret(a, b) {
  if (typeof a !== 'string' || a.length === 0) return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// safeStorage must use real OS encryption (DPAPI on Windows); otherwise a plaintext marker could be forged.
function osEncrypted() {
  if (!safeStorage.isEncryptionAvailable()) return false;
  try { return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend?.() !== 'basic_text'; } catch { return true; }
}

async function loadActivation() {
  machineId = computeMachineId();
  const decrypt = (filename) => readFile(filename).then((data) => safeStorage.decryptStringAsync(data))
    .then(({ result }) => result).catch(() => '');
  const [saved, attempts] = await Promise.all([decrypt(marker()), decrypt(attemptsFile())]);
  active = sameSecret(saved, receiptFor(machineId));
  if (active || !attempts) return;
  try {
    const previous = JSON.parse(attempts);
    if (previous.version !== version || previous.machineId !== machineId) return;
    if (Number.isInteger(previous.failures) && previous.failures >= 0 && previous.failures < 5) failures = previous.failures;
    if (Number.isFinite(previous.waitUntil)) waitUntil = Math.min(previous.waitUntil, Date.now() + cooldown);
  } catch {}
}

function activationState() {
  return { version, active };
}

async function activate(code) {
  if (active) return activationState();
  if (!osEncrypted()) throw new Error('当前系统无法安全保存激活状态，请在正常的 Windows 账户下运行小金下载器。');
  const seconds = Math.ceil((waitUntil - Date.now()) / 1000);
  if (seconds > 0) throw new Error(`尝试次数过多，请在 ${seconds} 秒后重试。`);
  if (attempt) throw new Error('正在验证激活码。');
  if (typeof code !== 'string' || code.length < 1 || code.length > 128) throw new Error('请输入有效的激活码。');
  attempt = (async () => {
    const supplied = await derive(code.trim(), 'Jinkra local activation v2', keyDigest.length, scryptParams);
    if (supplied.length !== keyDigest.length || !timingSafeEqual(supplied, keyDigest)) {
      if (++failures >= 5) { waitUntil = Date.now() + cooldown; failures = 0; }
      await saveProtected(attemptsFile(), JSON.stringify({ version, machineId, failures, waitUntil })).catch(() => {});
      throw new Error('激活码不正确，请检查后重试。');
    }
    await saveProtected(marker(), receiptFor(machineId));
    active = true;
    await rm(attemptsFile(), { force: true }).catch(() => {});
    return activationState();
  })().finally(() => { attempt = undefined; });
  return attempt;
}

async function saveProtected(file, value) {
  const encrypted = await safeStorage.encryptStringAsync(value);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + process.pid + '.tmp';
  await writeFile(temp, encrypted);
  await rename(temp, file).catch(async (error) => { await rm(temp, { force: true }); throw error; });
}

module.exports = { activate, activationState, loadActivation };
