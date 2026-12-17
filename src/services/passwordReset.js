'use strict';
// Password reset: a random token is emailed; only its SHA-256 hash is stored. Tokens last 1 hour,
// work once, and only at the organization that issued them.
const crypto = require('node:crypto');
const { withOrg, withPlatform } = require('../db/tenant');
const mailer = require('../adapters/mailer');
const { hashPassword } = require('./authService');
const { audit } = require('./audit');

const TTL_MIN = 60;
const INVITE_HOURS = 72;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const runner = (org) => (org ? (fn) => withOrg(org.id, fn) : withPlatform);

/** Always resolves the same way whether or not the email exists (no account probing). */
async function requestReset({ org, email, baseUrl, ip }) {
  const run = runner(org);
  const user = await run((t) => {
    const q = t('users').whereRaw('lower(email) = lower(?)', [String(email || '').trim()]).where({ active: true });
    return org ? q.where({ org_id: org.id }).first() : q.whereNull('org_id').first();
  });
  if (!user) return;
  const token = crypto.randomBytes(32).toString('base64url');
  await run((t) => t('password_resets').insert({
    org_id: org?.id ?? null, user_id: user.id, token_hash: sha256(token),
    expires_at: new Date(Date.now() + TTL_MIN * 60000),
  }));
  await mailer.send({
    to: user.email,
    subject: `Reset your ${org ? org.name : 'Workdule'} password`,
    text: `Someone asked to reset the password for ${user.email}.\n\nOpen this link within ${TTL_MIN} minutes:\n${baseUrl}/password/reset/${token}\n\nIf it wasn't you, ignore this email.`,
  });
  await audit({ orgId: org?.id ?? null, userId: user.id, action: 'password.reset_requested', ip });
}

/** Invite link for a new user (switch USER_INVITES): like a reset, but valid 72 hours. */
async function sendInvite({ org, user, baseUrl, byUserId, ip }) {
  const token = crypto.randomBytes(32).toString('base64url');
  await runner(org)(async (t) => {
    await t('password_resets').where({ user_id: user.id, purpose: 'invite' }).whereNull('used_at').update({ used_at: t.fn.now() });
    await t('password_resets').insert({ org_id: org?.id ?? null, user_id: user.id, token_hash: sha256(token), purpose: 'invite',
      expires_at: new Date(Date.now() + INVITE_HOURS * 3600000) });
    await t('users').where({ id: user.id }).update({ invited_at: t.fn.now() });
  });
  await mailer.send({
    to: user.email,
    subject: `You're invited to ${org ? org.name : 'Workdule'} on Workdule`,
    text: `Hi ${user.name},\n\nYou have a Workdule login${org ? ` at ${org.name}` : ''}. Choose your password here (the link works for ${INVITE_HOURS} hours):\n${baseUrl}/password/reset/${token}\n\nYour login email is ${user.email}.`,
  });
  await audit({ orgId: org?.id ?? null, userId: byUserId, action: 'user.invited', entity: 'users', entityId: user.id, ip });
}

async function findValid(org, token, t) {
  return t('password_resets')
    .where({ token_hash: sha256(String(token || '')) })
    .modify((q) => (org ? q.where({ org_id: org.id }) : q.whereNull('org_id')))
    .whereNull('used_at').where('expires_at', '>', t.fn.now()).first();
}

const isValid = (org, token) => runner(org)((t) => findValid(org, token, t)).then(Boolean);

/** 'invite' or 'reset' (the page title differs), or null when the link is invalid. */
const purposeOf = (org, token) => runner(org)((t) => findValid(org, token, t)).then((r) => r?.purpose ?? null);

async function resetPassword({ org, token, password, ip }) {
  const hash = await hashPassword(password);
  return runner(org)(async (t) => {
    const row = await findValid(org, token, t);
    if (!row) return false;
    // Using an emailed link also proves the email address is theirs.
    await t('users').where({ id: row.user_id }).update({ password_hash: hash, failed_logins: 0, locked_until: null, email_verified_at: t.fn.now(), updated_at: t.fn.now() });
    await t('password_resets').where({ user_id: row.user_id }).whereNull('used_at').update({ used_at: t.fn.now() });
    // Sign the user out everywhere else.
    await t.raw(`DELETE FROM "session" WHERE sess->>'userId' = ?`, [row.user_id]);
    await audit({ orgId: org?.id ?? null, userId: row.user_id, action: 'password.reset', ip, trx: t });
    return true;
  });
}

module.exports = { requestReset, isValid, purposeOf, resetPassword, sendInvite, TTL_MIN, INVITE_HOURS };
