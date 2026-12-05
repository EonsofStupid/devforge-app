// Authenticated, encrypted local endpoint announcement. The pairing key is
// provided out of band; the file must never contain it in plaintext.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const urlPattern = /^http:\/\/127\.0\.0\.1:\d{1,5}\/mcp$/;
function keyBytes(key) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid pairing key.');
  return Buffer.from(key, 'hex');
}
async function publish(file, key, config) {
  if (!urlPattern.test(config.url) || !/^Bearer [a-f0-9]{64}$/.test(config.headers?.Authorization || '')) throw new Error('Invalid local endpoint.');
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes(key), nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()]);
  const envelope = JSON.stringify({ version: 1, nonce: nonce.toString('base64'), body: body.toString('base64'), tag: cipher.getAuthTag().toString('base64') });
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try { await fs.writeFile(temp, envelope, { mode: 0o600, flag: 'wx' }); await fs.rename(temp, file); }
  finally { await fs.unlink(temp).catch(() => {}); }
}
async function read(file, key) {
  const raw = await fs.readFile(file, 'utf8');
  if (raw.length > 4096) throw new Error('Invalid bridge announcement.');
  const envelope = JSON.parse(raw);
  if (envelope.version !== 1 || typeof envelope.nonce !== 'string' || typeof envelope.body !== 'string' || typeof envelope.tag !== 'string') throw new Error('Invalid bridge announcement.');
  const nonce = Buffer.from(envelope.nonce, 'base64'), tag = Buffer.from(envelope.tag, 'base64');
  if (nonce.length !== 12 || tag.length !== 16) throw new Error('Invalid bridge announcement.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes(key), nonce);
  decipher.setAuthTag(tag);
  const config = JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.body, 'base64')), decipher.final()]).toString('utf8'));
  if (!urlPattern.test(config.url) || !/^Bearer [a-f0-9]{64}$/.test(config.headers?.Authorization || '')) throw new Error('Invalid local endpoint.');
  return config;
}
module.exports = { publish, read };
