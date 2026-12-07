// Signed update manifest for 小金下载器 releases (ed25519, same scheme as 小金工具箱).
const { verify } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const REPO = 'Jinkra/XJ-Downloader';
const manifestName = 'xj-downloader-update.json';
const notesLimit = 24000;
const releaseFilename = (version) => `XJ-Downloader-Setup-${version}-x64.exe`;
const versionPattern = /^\d{1,7}\.\d{1,7}\.\d{1,7}$/;

function validUpdate({ version, size, sha256 }) {
  return typeof version === 'string' && versionPattern.test(version) && Number.isSafeInteger(size) && size >= 4096 &&
    size <= 900 * 1024 * 1024 && typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256);
}

function manifestMessage({ version, size, sha256, notes = '' }) {
  return Buffer.from('xj-downloader/windows-x64/update-v1\n' + JSON.stringify([version, size, sha256, notes]));
}

function verifiedManifest(manifest) {
  if (!manifest || !validUpdate(manifest) || typeof (manifest.notes ?? '') !== 'string' || (manifest.notes || '').length > notesLimit) {
    throw new Error('更新清单格式无效。');
  }
  if (typeof manifest.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(manifest.signature)) throw new Error('更新清单缺少签名。');
  const key = readFileSync(path.join(__dirname, 'update-public-key.pem'));
  if (!verify(null, manifestMessage(manifest), key, Buffer.from(manifest.signature, 'base64'))) throw new Error('更新清单签名校验失败。');
  const { version, size, sha256, notes = '' } = manifest;
  return { version, size, sha256, notes };
}

// 音乐引擎单独发布在固定的 music-engine 预发布版本里，清单用同一把密钥签名，但签名内容带不同前缀，
// 安装包清单和引擎清单不能互相冒充。
const ENGINE_TAG = 'music-engine';
const engineManifestName = 'xj-music-engine.json';
const engineFilename = (version) => `xj-music-engine-${version}.exe`;
function engineManifestMessage({ version, size, sha256 }) {
  return Buffer.from('xj-downloader/windows-x64/music-engine-v1\n' + JSON.stringify([version, size, sha256]));
}
function verifiedEngineManifest(manifest) {
  if (!manifest || !validUpdate(manifest)) throw new Error('引擎清单格式无效。');
  if (typeof manifest.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(manifest.signature)) throw new Error('引擎清单缺少签名。');
  const key = readFileSync(path.join(__dirname, 'update-public-key.pem'));
  if (!verify(null, engineManifestMessage(manifest), key, Buffer.from(manifest.signature, 'base64'))) throw new Error('引擎清单签名校验失败。');
  const { version, size, sha256 } = manifest;
  return { version, size, sha256 };
}

module.exports = { REPO, manifestName, notesLimit, releaseFilename, manifestMessage, verifiedManifest,
  ENGINE_TAG, engineManifestName, engineFilename, engineManifestMessage, verifiedEngineManifest };
