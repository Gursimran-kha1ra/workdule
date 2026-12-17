'use strict';
// Sign-in rules: per-organization accounts, lockout after repeated failures, constant-ish timing
// so a wrong email and a wrong password look the same from outside.
const bcrypt = require('bcryptjs');
const { withOrg, withPlatform } = require('../db/tenant');
const { audit } = require('./audit');

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-password', 10);

/**
 * @param {object|null} org   null = platform sign-in at the root domain
 * @returns {Promise<{ ok: true, user } | { ok: false, reason: 'invalid'|'locked' }>}
 */
async function signIn({ org, email, password, ip }) {
  const run = org ? (fn) => withOrg(org.id, fn) : withPlatform;
  const orgId = org?.id ?? null;

  const user = await run((t) => {
    const q = t('users').whereRaw('lower(email) = lower(?)', [String(email || '').trim()]);
    return orgId ? q.where({ org_id: orgId }).first() : q.whereNull('org_id').first();
  });

  if (!user || !user.active) {
    await bcrypt.compare(String(password || ''), DUMMY_HASH);
    await audit({ orgId, action: 'login.failed', meta: { email: String(email || '').slice(0, 200) }, ip });
    return { ok: false, reason: 'invalid' };
  }
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    await audit({ orgId, userId: user.id, action: 'login.locked', ip });
    return { ok: false, reason: 'locked' };
  }

  const good = await bcrypt.compare(String(password || ''), user.password_hash);
  if (!good) {
    const failed = user.failed_logins + 1;
    const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60000) : null;
    await run((t) => t('users').where({ id: user.id }).update({ failed_logins: lock ? 0 : failed, locked_until: lock }));
    await audit({ orgId, userId: user.id, action: lock ? 'login.locked_out' : 'login.failed', ip });
    return { ok: false, reason: lock ? 'locked' : 'invalid' };
  }

  await run((t) => t('users').where({ id: user.id }).update({ failed_logins: 0, locked_until: null, last_login_at: t.fn.now() }));
  await audit({ orgId, userId: user.id, action: 'login.success', ip });
  return { ok: true, user };
}

const hashPassword = (pw) => bcrypt.hash(pw, 12);

module.exports = { signIn, hashPassword, MAX_FAILED, LOCK_MINUTES };
