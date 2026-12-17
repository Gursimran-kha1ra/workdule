'use strict';
// Two-step login pages: code entry at login, first-time setup, and admin reset.
const QRCode = require('qrcode');
const mfa = require('../services/mfa');
const totp = require('../services/totp');
const m = require('../models');
const { homeFor, authorize } = require('../policy');
const { isUuid } = require('../db/tenant');
const { notFound, HttpError } = require('../utils/errors');
const rolesSvc = require('../services/roles');
const { attachAccess } = require('../middleware/auth');
const loginCodes = require('../services/loginCodes');
const features = require('../config/features');

const PENDING_MINUTES = 10;
const MAX_TRIES = 5;
const auth = (res, view, locals, status = 200) => res.status(status).render(view, { layout: 'layouts/auth', ...locals });

function pending(req) {
  const p = req.session.mfaPending;
  if (!p) return null;
  const orgOk = (p.orgId ?? null) === (req.org?.id ?? null);
  if (!orgOk || Date.now() - p.at > PENDING_MINUTES * 60000) { delete req.session.mfaPending; return null; }
  return p;
}

async function finishLogin(req, p) {
  await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
  req.session.userId = p.userId;
  req.session.orgId = p.orgId ?? null;
  if (p.remember) req.session.cookie.maxAge = 30 * 24 * 3600 * 1000;
}

module.exports = {
  codeForm(req, res) {
    const p = pending(req);
    if (!p) return res.redirect('/login');
    auth(res, 'pages/auth/two-step', { title: 'Two-step login', error: null, method: p.method || 'totp', masked: p.email ? loginCodes.mask(p.email) : null });
  },

  async resend(req, res) {
    const p = pending(req);
    if (!p || p.method !== 'email') return res.redirect('/login');
    const user = await mfa.loadUser(p.orgId, p.userId);
    const r = await loginCodes.issue({ org: req.org, user, ip: req.ip });
    req.flash(r.sent ? 'success' : 'warning', r.sent ? 'A new code is on its way.' : `Wait a minute before asking for another code.`);
    res.redirect('/login/two-step');
  },

  async verify(req, res) {
    const p = pending(req);
    if (!p) return res.redirect('/login');
    const method = p.method || 'totp';
    const result = method === 'email'
      ? await loginCodes.verify({ orgId: p.orgId, userId: p.userId, code: req.body.code })
      : await mfa.verifyLogin({ orgId: p.orgId, userId: p.userId, code: req.body.code, ip: req.ip });
    if (!result.ok) {
      p.tries = (p.tries || 0) + 1;
      if (p.tries >= MAX_TRIES) {
        delete req.session.mfaPending;
        req.flash('danger', 'Too many wrong codes. Log in again.');
        return res.redirect('/login');
      }
      return auth(res, 'pages/auth/two-step', { title: 'Two-step login', method, masked: p.email ? loginCodes.mask(p.email) : null,
        error: method === 'email' ? (result.expired ? 'That code has expired. Ask for a new one.' : 'That code is not right. Use the newest email.') : 'That code is not right. Use the newest code in your app.' }, 401);
    }
    const user = await mfa.loadUser(p.orgId, p.userId);
    await finishLogin(req, p);
    if (result.usedRecovery) req.flash('warning', `Recovery code used. ${result.left} left. Set up a new phone soon (ask an admin to reset two-step login).`);
    res.redirect(p.next || homeFor(req.org ? await attachAccess({ ...user, active: true }, req.org) : { ...user, active: true }));
  },

  async setupForm(req, res) {
    if (!req.user) return res.redirect('/login');
    if (features.twoStep === 'off') { req.flash('warning', 'Two-step login is switched off for this installation.'); return res.redirect('/'); }
    if (req.user.mfa_enabled_at) return res.redirect(homeFor(req.user));
    if (!req.session.mfaSetupSecret) req.session.mfaSetupSecret = totp.newSecret();
    const secret = req.session.mfaSetupSecret;
    const issuer = req.org ? `Workdule ${req.org.name}` : 'Workdule';
    const svg = await QRCode.toString(totp.otpauthUrl({ secret, account: req.user.email, issuer }), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    auth(res, 'pages/auth/two-step-setup', { title: 'Set up two-step login', svg, secret: secret.match(/.{1,4}/g).join(' '), error: null, required: mfa.isRequired(req.user, req.org) });
  },

  async setup(req, res) {
    if (!req.user) return res.redirect('/login');
    if (features.twoStep === 'off') return res.redirect('/');
    const secret = req.session.mfaSetupSecret;
    if (!secret || req.user.mfa_enabled_at) return res.redirect('/account/two-step/setup');
    const r = await mfa.enable({ orgId: req.org?.id ?? null, userId: req.user.id, secret, code: req.body.code, ip: req.ip });
    if (!r.ok) {
      const issuer = req.org ? `Workdule ${req.org.name}` : 'Workdule';
      const svg = await QRCode.toString(totp.otpauthUrl({ secret, account: req.user.email, issuer }), { type: 'svg', margin: 1 });
      return auth(res, 'pages/auth/two-step-setup', { title: 'Set up two-step login', svg, secret: secret.match(/.{1,4}/g).join(' '),
        error: 'That code is not right. Check the time on your phone is automatic, then try the newest code.', required: mfa.isRequired(req.user, req.org) }, 422);
    }
    delete req.session.mfaSetupSecret;
    auth(res, 'pages/auth/two-step-codes', { title: 'Save your recovery codes', codes: r.codes, next: homeFor(req.user) });
  },

  async resetForm(req, res) {
    authorize(req.user, 'users.manage');
    const target = await loadTarget(req);
    res.render('pages/auth/two-step-reset', { title: 'Reset two-step login', target });
  },

  async reset(req, res) {
    authorize(req.user, 'users.manage');
    const target = await loadTarget(req);
    await mfa.reset({ orgId: req.org.id, userId: target.id, byUserId: req.user.id, ip: req.ip });
    req.flash('success', `${target.name} will set up two-step login again at their next login.`);
    res.redirect(`/users/${target.id}/edit`);
  },
};

module.exports.inviteForm = async (req, res) => {
  authorize(req.user, 'users.manage');
  const target = await loadTarget(req);
  res.render('pages/auth/invite-resend', { title: 'Send invite again', id: target.id });
};

/** Re-send an invite link (USER_INVITES on, user has never logged in). */
module.exports.resendInvite = async (req, res) => {
  authorize(req.user, 'users.manage');
  if (!features.userInvites) throw new HttpError(404, 'Invites are switched off.');
  const target = await loadTarget(req);
  await require('../services/passwordReset').sendInvite({ org: req.org, user: target, baseUrl: `${req.protocol}://${req.get('host')}`, byUserId: req.user.id, ip: req.ip });
  req.flash('success', `Invite sent again to ${target.email}.`);
  res.redirect(`/users/${target.id}/edit`);
};

async function loadTarget(req) {
  if (!isUuid(req.params.id)) throw notFound('User');
  const target = await m.users.forOrg(req.org.id).find(req.params.id);
  if (!target) throw notFound('User');
  if (target.id === req.user.id) throw new HttpError(403, 'Ask another admin to reset your own two-step login.');
  if (!rolesSvc.canManageUser(req.user, target, req.user.orgRoles?.[target.role] ?? rolesSvc.build(target.role))) throw new HttpError(403, 'You cannot reset this user.');
  return target;
}
