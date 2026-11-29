// Writes the signed update manifest next to the installer:
//   XJ_UPDATE_SIGNING_KEY=<base64 pkcs8 der> node scripts/sign-release.cjs [release-notes.md]
const { createHash, createPrivateKey, sign } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { version } = require('../package.json');
const { manifestName, notesLimit, releaseFilename, manifestMessage, verifiedManifest } = require('../src/update-manifest.cjs');

(async () => {
  const encoded = process.env.XJ_UPDATE_SIGNING_KEY;
  if (!encoded) throw new Error('缺少 XJ_UPDATE_SIGNING_KEY 签名密钥。');
  const key = createPrivateKey({ key: Buffer.from(encoded.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  const dir = path.resolve(__dirname, '..', 'release');
  const filename = releaseFilename(version);
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(path.join(dir, filename))) { size += chunk.length; hash.update(chunk); }
  const notes = process.argv[2] ? (await readFile(process.argv[2], 'utf8')).trim().slice(0, notesLimit) : '';
  const manifest = { version, size, sha256: hash.digest('hex'), notes };
  manifest.signature = sign(null, manifestMessage(manifest), key).toString('base64');
  verifiedManifest(manifest); // refuses to publish if the key does not match the app's public key
  await writeFile(path.join(dir, manifestName), JSON.stringify(manifest) + '\n');
  await writeFile(path.join(dir, filename + '.sha256'), `${manifest.sha256}  ${filename}\n`);
  console.log('已签名', manifestName, version, manifest.sha256.slice(0, 12));
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
