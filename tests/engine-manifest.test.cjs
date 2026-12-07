const test = require('node:test');
const assert = require('node:assert');
const { generateKeyPairSync, sign } = require('node:crypto');
const { engineManifestMessage, manifestMessage, verifiedEngineManifest, engineFilename } = require('../src/update-manifest.cjs');

const manifest = { version: '1.0.1', size: 12 * 1024 * 1024, sha256: 'a'.repeat(64) };

test('引擎清单与安装包清单的签名内容不同，不能互相冒充', () => {
  assert.notDeepStrictEqual(engineManifestMessage(manifest), manifestMessage({ ...manifest, notes: '' }));
});

test('不是发布密钥签的引擎清单会被拒绝', () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const signature = sign(null, engineManifestMessage(manifest), privateKey).toString('base64');
  assert.throws(() => verifiedEngineManifest({ ...manifest, signature }), /签名校验失败/);
});

test('格式不对的引擎清单会被拒绝', () => {
  assert.throws(() => verifiedEngineManifest({ ...manifest, version: '1.0' }), /格式无效/);
  assert.throws(() => verifiedEngineManifest({ ...manifest, sha256: 'xyz' }), /格式无效/);
  assert.throws(() => verifiedEngineManifest(manifest), /缺少签名/);
});

test('引擎文件名带版本号', () => {
  assert.strictEqual(engineFilename('1.2.3'), 'xj-music-engine-1.2.3.exe');
});
