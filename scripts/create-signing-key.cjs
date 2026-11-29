// One-off: creates the ed25519 update-signing key pair.
// The private key goes to a file outside the repository (argument 1); keep it secret and add it to
// GitHub → Settings → Secrets → Actions as XJ_UPDATE_SIGNING_KEY. The public key ships in the app.
const { generateKeyPairSync } = require('node:crypto');
const { existsSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const target = process.argv[2];
if (!target) throw new Error('用法：node scripts/create-signing-key.cjs <私钥保存路径>');
if (existsSync(target)) throw new Error('私钥文件已存在，不覆盖：' + target);
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
writeFileSync(target, privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), { mode: 0o600 });
writeFileSync(path.join(__dirname, '..', 'src', 'update-public-key.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
console.log('已生成签名密钥。私钥：' + target);
