'use strict';
// AES-256-GCM for secrets stored in the database (two-step login secrets, later integration keys).
// Output format: v1.<iv>.<tag>.<ciphertext>, all base64url. "v1" lets the key be rotated later.
const crypto = require('node:crypto');
const env = require('../config/env');

const key = () => Buffer.from(env.ENCRYPTION_KEY, 'base64');

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), data].map((x) => (typeof x === 'string' ? x : x.toString('base64url'))).join('.');
}

function decrypt(token) {
  const [v, iv, tag, data] = String(token).split('.');
  if (v !== 'v1') throw new Error('Unknown secret format');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

module.exports = { encrypt, decrypt, sha256 };
