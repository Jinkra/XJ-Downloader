// 为单独发布的音乐引擎生成签名清单：
//   XJ_UPDATE_SIGNING_KEY=<base64 pkcs8 der> node scripts/sign-engine.cjs <引擎 exe>
// 输出到 exe 同目录：xj-music-engine-<版本>.exe 与 xj-music-engine.json
const { createHash, createPrivateKey, sign } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { copyFile, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { engineManifestName, engineFilename, engineManifestMessage, verifiedEngineManifest } = require('../src/update-manifest.cjs');

(async () => {
  const encoded = process.env.XJ_UPDATE_SIGNING_KEY;
  if (!encoded) throw new Error('缺少 XJ_UPDATE_SIGNING_KEY 签名密钥。');
  const exe = path.resolve(process.argv[2] || '');
  if (!process.argv[2]) throw new Error('请传入引擎 exe 路径。');
  const version = (await readFile(path.resolve(__dirname, '..', 'engines', 'music', 'VERSION'), 'utf8')).trim();
  const key = createPrivateKey({ key: Buffer.from(encoded.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(exe)) { size += chunk.length; hash.update(chunk); }
  const manifest = { version, size, sha256: hash.digest('hex') };
  manifest.signature = sign(null, engineManifestMessage(manifest), key).toString('base64');
  verifiedEngineManifest(manifest); // 私钥与软件内置公钥不匹配时拒绝发布
  const dir = path.dirname(exe);
  await copyFile(exe, path.join(dir, engineFilename(version)));
  await writeFile(path.join(dir, engineManifestName), JSON.stringify(manifest) + '\n');
  console.log('已签名音乐引擎', version, manifest.sha256.slice(0, 12));
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
