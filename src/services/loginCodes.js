'use strict';
// Emailed 6-digit login codes (switch EMAIL_LOGIN_CODE). Valid 10 minutes, 5 tries, one use,
// at most one new code a minute while the last one is unused. Only a hash is stored.
const crypto = require('node:crypto');
const { withOrg, withPlatform } = require('../db/tenant');
const { sha256 } = require('../utils/crypto');
const mailer = require('../adapters/mailer');
const { audit } = require('./audit');

const TTL_MIN = 10;
const MAX_TRIES = 5;
const RESEND_SECONDS = 60;
const run = (orgId) => (orgId ? (fn) => withOrg(orgId, fn) : withPlatform);
const hash = (userId, code) => sha256(`${userId}:${code}`);

/** Mask "officer@transworld.test" -> "o******@transworld.test" */
const mask = (email) => String(email).replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.min(b.length, 6)) + c);

async function issue({ org, user, ip }) {
  const orgId = org?.id ?? null;
  return run(orgId)(async (t) => {
    // Throttle only while a recent code is still unused (a used code means they already got in).
    const recent = await t('login_codes').where({ user_id: user.id }).whereNull('used_at')
      .where('created_at', '>', new Date(Date.now() - RESEND_SECONDS * 1000)).first();
    if (recent) return { sent: false, wait: true };
    await t('login_codes').where({ user_id: user.id }).whereNull('used_at').update({ used_at: t.fn.now() }); // older codes stop working
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    await t('login_codes').insert({ org_id: orgId, user_id: user.id, code_hash: hash(user.id, code), expires_at: new Date(Date.now() + TTL_MIN * 60000) });
    await mailer.send({
      to: user.email,
      subject: `${code} is your ${org ? org.name : 'Workdule'} login code`,
      text: `Your login code is ${code}\n\nIt works for ${TTL_MIN} minutes. If you did not just try to log in, change your password.`,
    });
    await audit({ orgId, userId: user.id, action: 'login.email_code_sent', ip, trx: t });
    return { sent: true };
  });
}

async function verify({ orgId, userId, code }) {
  const c = String(code || '').replace(/\s/g, '');
  return run(orgId)(async (t) => {
    const row = await t('login_codes').where({ user_id: userId }).whereNull('used_at').where('expires_at', '>', t.fn.now())
      .orderBy('created_at', 'desc').forUpdate().first();
    if (!row) return { ok: false, expired: true };
    if (row.attempts >= MAX_TRIES) return { ok: false, expired: true };
    const good = /^\d{6}$/.test(c) && crypto.timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(hash(userId, c)));
    if (!good) {
      await t('login_codes').where({ id: row.id }).update({ attempts: row.attempts + 1 });
      return { ok: false };
    }
    await t('login_codes').where({ id: row.id }).update({ used_at: t.fn.now() });
    return { ok: true };
  });
}

module.exports = { issue, verify, mask, TTL_MIN, RESEND_SECONDS };
