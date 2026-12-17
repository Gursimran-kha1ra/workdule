'use strict';
// Loads the signed-in user. A session is only valid on the organization it was created for:
// a Trans World session presented to any other organization (or to the platform host) is
// treated as signed out. This matters most on localhost, where every org shares one cookie.
const { withOrg, withPlatform } = require('../db/tenant');
const { homeFor } = require('../policy');
const roles = require('../services/roles');
const { enabledModules } = require('../services/modules');

const USER_COLS = ['id', 'org_id', 'email', 'name', 'role', 'guard_id', 'active', 'mfa_enabled_at'];

/**
 * Adds what the user may do in their company: the company's version of their role (perms, scope,
 * label), all the company's roles (for the Users page), the company's modules, and for own-sites
 * roles the sites they look after. Unknown role = no permissions at all.
 */
async function attachAccess(user, org) {
  const orgId = org.id;
  const all = await withOrg(orgId, (t) => roles.list(t, orgId));
  user.orgRoles = Object.fromEntries(all.map((r) => [r.key, r]));
  const mine = user.orgRoles[user.role];
  user.perms = mine ? mine.perms : new Set();
  user.scope = mine ? mine.scope : 'all';
  user.roleLabel = mine ? mine.label : user.role;
  user.modules = enabledModules(org);
  if (user.scope === 'own_sites') {
    user.siteIds = await withOrg(orgId, (t) => t('site_supervisors').where({ org_id: orgId, user_id: user.id }).pluck('site_id'));
  }
  return user;
}

async function loadUser(req, res, next) {
  req.user = null;
  const s = req.session;
  if (s?.userId) {
    const orgId = req.org?.id ?? null;
    if ((s.orgId ?? null) === orgId) {
      const user = orgId
        ? await withOrg(orgId, (t) => t('users').where({ id: s.userId, org_id: orgId }).first(USER_COLS))
        : await withPlatform((t) => t('users').where({ id: s.userId }).whereNull('org_id').first(USER_COLS));
      if (user?.active) {
        if (orgId) await attachAccess(user, req.org);
        req.user = user;
      }
    }
  }
  res.locals.currentUser = req.user;
  next();
}

const requireLogin = (req, res, next) => {
  if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  next();
};

/** Owners, admins and platform staff must set up two-step login before using anything else. */
const MFA_FREE = new Set(['/account/two-step/setup', '/logout']);
function requireMfaSetup(req, res, next) {
  const mfa = require('../services/mfa');
  if (req.user && !req.user.mfa_enabled_at && mfa.isRequired(req.user, req.org) && !MFA_FREE.has(req.path)) {
    return res.redirect('/account/two-step/setup');
  }
  next();
}

const redirectIfLoggedIn = (req, res, next) => (req.user ? res.redirect(homeFor(req.user)) : next());

module.exports = { attachAccess, loadUser, requireLogin, redirectIfLoggedIn, requireMfaSetup };
