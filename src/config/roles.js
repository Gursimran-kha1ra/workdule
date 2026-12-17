'use strict';
// The built-in roles. What each may do lives in config/permissions.js (defaults) and each
// company's changes in org_roles (services/roles.js), never here.
const ROLES = Object.freeze([
  { key: 'platform_owner', label: 'Platform owner (Noorix Labs)', rank: 100, platform: true },
  { key: 'org_owner', label: 'Owner', rank: 50 },
  { key: 'org_admin', label: 'Admin', rank: 40 },
  { key: 'account_manager', label: 'Account manager', rank: 35 },
  { key: 'scheduling_officer', label: 'Scheduler', rank: 30 },
  { key: 'payroll', label: 'Payroll', rank: 30 },
  { key: 'supervisor', label: 'Supervisor', rank: 20 },
  { key: 'guard', label: 'Guard', rank: 10 },
]);

const byKey = Object.fromEntries(ROLES.map((r) => [r.key, r]));
const ORG_ROLE_KEYS = ROLES.filter((r) => !r.platform).map((r) => r.key);

/**
 * Roles this user may give to other users: only roles whose permissions they hold themselves
 * (Owner: any role). user.orgRoles (set at login) includes the company's custom roles; without it
 * (tests, scripts) the built-in defaults are used.
 */
function assignableRoles(user) {
  const svc = require('../services/roles');
  if (!user) return [];
  const all = user.orgRoles ? Object.values(user.orgRoles) : ORG_ROLE_KEYS.map((k) => svc.build(k));
  const me = user.perms ? user : { ...user, perms: svc.build(user.role)?.perms || new Set() };
  return all.filter((r) => svc.canGive(me, r)).map((r) => ({ key: r.key, label: r.label }));
}

module.exports = { ROLES, ORG_ROLE_KEYS, roleLabel: (k) => byKey[k]?.label ?? k, assignableRoles, byKey };
