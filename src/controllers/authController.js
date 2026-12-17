'use strict';
const v = require('../validators/auth');
const { signIn } = require('../services/authService');
const resets = require('../services/passwordReset');
const { organizations } = require('../models');
const { orgUrl } = require('../middleware/tenant');
const { homeFor } = require('../policy');
const { attachAccess } = require('../middleware/auth');
const { audit } = require('../services/audit');
const env = require('../config/env');
const features = require('../config/features');
const loginCodes = require('../services/loginCodes');

const auth = (res, view, locals = {}) => res.render(view, { layout: 'layouts/auth', ...locals });
const safeNext = (n) => (typeof n === 'string' && /^\/(?!\/)[\w\-/?=&%.]*$/.test(n) ? n : null);
const baseUrl = (req) => `${req.protocol}://${req.get('host')}`;

module.exports = {
  /** Root domain: organization finder. On an org address, "/" goes to login or home. */
  root(req, res) {
    if (req.org) return res.redirect(req.user ? homeFor(req.user) : '/login');
    // Signed-in users go to their home, except when they asked for the finder (local "Switch" link).
    if (req.user && !req.finderRequested) return res.redirect(homeFor(req.user));
    auth(res, 'pages/auth/find', { title: 'Sign in to Workdule', values: {}, errors: {} });
  },

  async find(req, res) {
    const parsed = v.find.safeParse(req.body);
    const slug = parsed.success ? parsed.data.slug : String(req.body.slug || '');
    const org = parsed.success ? await organizations.findBySlug(slug) : null;
    if (!org || org.status !== 'active') {
      return res.status(422).render('pages/auth/find', {
        layout: 'layouts/auth', title: 'Sign in to Workdule', values: { slug },
        errors: { slug: parsed.success ? `No organization found at ${slug}.${env.APP_DOMAIN}` : v.fieldErrors(parsed.error).slug },
      });
    }
    // Dev with ?org= : stay on localhost. Otherwise go to the company's own address.
    if (env.ALLOW_ORG_QUERY && req.query.mode === 'query') return res.redirect(`/login?org=${org.slug}`);
    res.redirect(orgUrl(req, org.slug));
  },

  loginForm(req, res) {
    auth(res, 'pages/auth/login', { title: 'Log in', values: {}, errors: {}, next: safeNext(req.query.next) });
  },

  async login(req, res) {
    const parsed = v.login.safeParse(req.body);
    const next = safeNext(req.body.next);
    const fail = (status, message, errors = {}) => res.status(status).render('pages/auth/login', {
      layout: 'layouts/auth', title: 'Log in', values: { email: req.body.email }, errors, message, next,
    });
    if (!parsed.success) return fail(422, null, v.fieldErrors(parsed.error));

    const result = await signIn({ org: req.org, email: parsed.data.email, password: parsed.data.password, ip: req.ip });
    if (!result.ok) {
      return fail(401, result.reason === 'locked'
        ? 'Too many failed attempts. This account is locked for 15 minutes.'
        : 'Email or password is incorrect.');
    }
    // New session id on login (prevents session fixation), bound to this organization.
    await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
    // Password is right. With a second step switched on, the session is NOT signed in until the code is checked.
    const mfa = require('../services/mfa');
    const pendingBase = { userId: result.user.id, orgId: req.org?.id ?? null, at: Date.now(), tries: 0, remember: Boolean(parsed.data.remember), next };
    if (mfa.asksTotp(result.user)) {
      req.session.mfaPending = { ...pendingBase, method: 'totp' };
      return res.redirect('/login/two-step');
    }
    if (features.emailLoginCode) {
      req.session.mfaPending = { ...pendingBase, method: 'email', email: result.user.email };
      await loginCodes.issue({ org: req.org, user: result.user, ip: req.ip });
      return res.redirect('/login/two-step');
    }
    req.session.userId = result.user.id;
    req.session.orgId = req.org?.id ?? null;
    if (parsed.data.remember) req.session.cookie.maxAge = 30 * 24 * 3600 * 1000;
    const who = req.org ? await attachAccess({ ...result.user, active: true }, req.org) : result.user;
    if (require('../services/mfa').isRequired(who, req.org)) return res.redirect('/account/two-step/setup');
    res.redirect(next || homeFor(who));
  },

  async logout(req, res) {
    const { user, org } = req;
    await new Promise((resolve) => req.session.destroy(() => resolve()));
    res.clearCookie('wd.sid');
    if (user) await audit({ orgId: org?.id ?? null, userId: user.id, action: 'logout', ip: req.ip });
    res.redirect('/login');
  },

  forgotForm(req, res) {
    auth(res, 'pages/auth/forgot', { title: 'Reset password', values: {}, errors: {}, sent: false });
  },

  async forgot(req, res) {
    const parsed = v.forgot.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).render('pages/auth/forgot', { layout: 'layouts/auth', title: 'Reset password', values: req.body, errors: v.fieldErrors(parsed.error), sent: false });
    }
    await resets.requestReset({ org: req.org, email: parsed.data.email, baseUrl: baseUrl(req), ip: req.ip });
    auth(res, 'pages/auth/forgot', { title: 'Reset password', values: {}, errors: {}, sent: true });
  },

  async resetForm(req, res) {
    const purpose = await resets.purposeOf(req.org, req.params.token);
    auth(res, 'pages/auth/reset', { title: purpose === 'invite' ? 'Welcome: choose your password' : 'Choose a new password', valid: Boolean(purpose), token: req.params.token, errors: {} });
  },

  async reset(req, res) {
    const parsed = v.reset.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).render('pages/auth/reset', { layout: 'layouts/auth', title: 'Choose a new password', valid: true, token: req.params.token, errors: v.fieldErrors(parsed.error) });
    }
    const ok = await resets.resetPassword({ org: req.org, token: req.params.token, password: parsed.data.password, ip: req.ip });
    if (!ok) return auth(res.status(410), 'pages/auth/reset', { title: 'Choose a new password', valid: false, token: null, errors: {} });
    req.flash('success', 'Password changed. You can log in now.');
    res.redirect('/login');
  },
};
