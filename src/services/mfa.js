'use strict';
// Two-step login rules. Required for the roles in org settings (default: owner, admin) and always
// for platform staff. Secrets are encrypted at rest; recovery codes are stored as SHA-256 hashes.
const { withOrg, withPlatform } = require('../db/tenant');
const { encrypt, decrypt, sha256 } = require('../utils/crypto');
const { orgSettings } = require('../config/orgDefaults');
const features = require('../config/features');
const totp = require('./totp');
const { audit } = require('./audit');

const run = (orgId) => (orgId ? (fn) => withOrg(orgId, fn) : withPlatform);
const scope = (q, orgId) => (orgId ? q.where({ org_id: orgId }) : q.whereNull('org_id'));

/** Must this user set up an authenticator app before using Workdule? Only when TWO_STEP=required. */
function isRequired(user, org) {
  if (!user || features.twoStep !== 'required') return false;
  if (user.role === 'platform_owner') return true;
  if ((orgSettings(org).mfaRequiredRoles || []).includes(user.role)) return true;
  // Company-made roles that can hand out access or change money also need it.
  return ['users.manage', 'roles.manage', 'rates.edit', 'settings.manage'].some((p) => user.perms?.has(p));
}

/** Is the authenticator code asked at login? Not when TWO_STEP=off, even for users who set one up. */
const asksTotp = (user) => features.twoStep !== 'off' && Boolean(user?.mfa_enabled_at);

async function loadUser(orgId, userId) {
  return run(orgId)((t) => scope(t('users').where({ id: userId }), orgId).first());
}

/** Verify a 6-digit code or a recovery code. Returns { ok, usedRecovery }. */
async function verifyLogin({ orgId, userId, code, ip }) {
  return run(orgId)(async (t) => {
    const u = await scope(t('users').where({ id: userId }), orgId).forUpdate().first();
    if (!u?.mfa_secret_enc) return { ok: false };
    const input = String(code || '').trim().toLowerCase();
    if (/^[a-z0-9]{4}-[a-z0-9]{4}$/.test(input)) {
      const hashes = u.mfa_recovery_hashes || [];
      const h = sha256(input);
      if (!hashes.includes(h)) return { ok: false };
      await t('users').where({ id: u.id }).update({ mfa_recovery_hashes: hashes.filter((x) => x !== h) });
      await audit({ orgId, userId: u.id, action: 'mfa.recovery_code_used', ip, meta: { left: hashes.length - 1 }, trx: t });
      return { ok: true, usedRecovery: true, left: hashes.length - 1 };
    }
    const step = totp.verify(decrypt(u.mfa_secret_enc), input, { lastStep: u.mfa_last_step });
    if (step == null) return { ok: false };
    await t('users').where({ id: u.id }).update({ mfa_last_step: step });
    return { ok: true, usedRecovery: false };
  });
}

/** Save a confirmed secret; returns the plain recovery codes to show once. */
async function enable({ orgId, userId, secret, code, ip }) {
  const step = totp.verify(secret, code);
  if (step == null) return { ok: false };
  const codes = totp.recoveryCodes();
  await run(orgId)((t) => scope(t('users').where({ id: userId }), orgId).update({
    mfa_secret_enc: encrypt(secret), mfa_enabled_at: t.fn.now(), mfa_last_step: step,
    mfa_recovery_hashes: codes.map(sha256), updated_at: t.fn.now(),
  }));
  await audit({ orgId, userId, action: 'mfa.enabled', ip });
  return { ok: true, codes };
}

/** Admin reset (lost phone): the user sets it up again at next login. Ends their sessions. */
async function reset({ orgId, userId, byUserId, ip }) {
  await run(orgId)(async (t) => {
    await scope(t('users').where({ id: userId }), orgId).update({ mfa_secret_enc: null, mfa_enabled_at: null, mfa_last_step: null, mfa_recovery_hashes: null });
    await t.raw(`DELETE FROM "session" WHERE sess->>'userId' = ?`, [userId]);
  });
  await audit({ orgId, userId: byUserId, action: 'mfa.reset', entity: 'users', entityId: userId, ip });
}

module.exports = { isRequired, asksTotp, loadUser, verifyLogin, enable, reset };
