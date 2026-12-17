'use strict';
const PERMISSIONS = require('../config/permissions');
const NAV = require('../config/nav');
const { HttpError } = require('../utils/errors');
const { permAllowed } = require('../services/modules');

// Record-level rules: applied when a record is passed to can(). Without a record, can() answers
// "may this user do this to at least some records" (used to show buttons and menus).
// Scope 'own_sites' (Supervisor by default; any company role can be set to it) limits the record rules.
const scopeOf = (user) => user.scope || (user.role === 'supervisor' ? 'own_sites' : 'all');
const ownSite = (user, rec) => scopeOf(user) !== 'own_sites' || (user.siteIds || []).includes(rec.site_id);
const RECORD_RULES = {
  'shifts.edit': ownSite,
  'shifts.publish': ownSite,
  'timeclock.approve': ownSite,
  'requests.decide': ownSite,
  'hours.answer': ownSite,
};

/**
 * The one policy check. can(user, 'sites.manage') or can(user, 'shifts.edit', shift) -> boolean.
 * Three questions, in order:
 *   1. Is the module that owns this permission switched on for the company? (user.modules)
 *   2. Does the user's role have it? (user.perms = the company's version of the role; without it,
 *      e.g. in unit tests or scripts, the default map in config/permissions.js)
 *   3. Does the record rule allow this record? (own sites)
 */
function can(user, perm, record) {
  if (!user || !user.active) return false;
  const roles = PERMISSIONS[perm];
  if (!roles) throw new Error(`Unknown permission "${perm}" - add it to config/permissions.js`);
  if (user.modules && !permAllowed(user.modules, perm)) return false;
  const has = user.perms && !perm.startsWith('platform.') ? user.perms.has(perm) : roles.includes(user.role);
  if (!has) return false;
  if (record && RECORD_RULES[perm]) return RECORD_RULES[perm](user, record);
  return true;
}

function authorize(user, perm, record) {
  if (!can(user, perm, record)) throw new HttpError(403, 'You do not have access to this page.');
}

/** Express middleware: requirePerm('sites.manage'). */
const requirePerm = (perm) => (req, res, next) => {
  if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  authorize(req.user, perm);
  next();
};

const menuFor = (user) => NAV.filter((item) => can(user, item.perm));

/** First page a user should land on after login. */
const homeFor = (user) => menuFor(user)[0]?.href ?? '/no-access';

module.exports = { scopeOf, can, authorize, requirePerm, menuFor, homeFor };
