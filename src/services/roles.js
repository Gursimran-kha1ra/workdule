'use strict';
// Company roles. The built-in roles come from config/permissions.js; each company can change them
// (add or remove permissions) and add its own (e.g. "HR") on the Roles page. Rules:
//   1. The Owner always has every permission and cannot be edited (key holder; no lock-out).
//   2. The Guard role is fixed (phone pages only).
//   3. Nobody gives more than they have: a role can only be given, edited or created with
//      permissions the person doing it holds themselves. Only an Owner can make an Owner.
//   4. Nobody edits their own role (no self-promotion, no locking yourself out).
//   5. Every change is written to the audit log.
const crypto = require('node:crypto');
const PERMISSIONS = require('../config/permissions');
const { ROLES, byKey: BUILTIN } = require('../config/roles');
const { MODULES, permModule } = require('../modules');
const { HttpError } = require('../utils/errors');

const ORG_PERMS = Object.keys(PERMISSIONS).filter((p) => !p.startsWith('platform.'));
const OWNER = 'org_owner';
const FIXED = new Set([OWNER, 'guard']);
const BUILTIN_ORG = ROLES.filter((r) => !r.platform).map((r) => r.key);

const defaultPerms = (key) => ORG_PERMS.filter((p) => PERMISSIONS[p].includes(key));
const defaultScope = (key) => (key === 'supervisor' ? 'own_sites' : 'all');

/** One role as the app uses it: { key, label, kind, fixed, perms:Set, scope }. row = org_roles row or undefined. */
function build(key, row) {
  const builtin = BUILTIN_ORG.includes(key);
  if (!builtin && !row) return null; // unknown or deleted custom role: no access
  const label = row?.label || BUILTIN[key]?.label || key;
  // Owner: every office permission. Guard self-service (me.*) is for logins linked to a guard record.
  if (key === OWNER) return { key, label, kind: 'builtin', fixed: true, perms: new Set(ORG_PERMS.filter((p) => !p.startsWith('me.'))), scope: 'all' };
  const base = builtin ? defaultPerms(key) : [];
  let perms = new Set(base);
  if (!FIXED.has(key) && row) {
    for (const p of row.added || []) if (ORG_PERMS.includes(p)) perms.add(p);
    for (const p of row.removed || []) perms.delete(p);
  }
  if (key === 'guard') perms = new Set(base);
  return { key, label, kind: builtin ? 'builtin' : 'custom', fixed: FIXED.has(key), perms, scope: row?.scope || defaultScope(key), changed: Boolean(row && builtin) };
}

/** All roles of a company, built-in first (by rank), then custom ones by name. t = transaction in withOrg. */
async function list(t, orgId) {
  const rows = await t('org_roles').where({ org_id: orgId });
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  const builtins = BUILTIN_ORG.map((k) => build(k, byKey[k]));
  const custom = rows.filter((r) => r.kind === 'custom').map((r) => build(r.key, r)).sort((a, b) => a.label.localeCompare(b.label));
  return [...builtins, ...custom];
}
async function find(t, orgId, key) {
  const row = await t('org_roles').where({ org_id: orgId, key }).first();
  return build(key, row);
}

const isOwner = (me) => me.role === OWNER;
// Guard self-service permissions (me.*) only reach the person's own shifts, so they do not count
// as "more access": an Admin can make someone a Guard or Supervisor without being a guard.
const SELF = (p) => p.startsWith('me.');
const holds = (me, perms) => [...perms].every((p) => SELF(p) || me.perms?.has(p));

/** Rule 3: may `me` give this role to someone (or change a user who has it)? */
function canGive(me, role) {
  if (!role) return isOwner(me);
  if (role.key === OWNER) return isOwner(me);
  return isOwner(me) || holds(me, role.perms);
}
/** May `me` change this user (role, details, deactivate)? Never yourself. */
const canManageUser = (me, target, role) => target.id !== me.id && canGive(me, role);

/** May `me` edit this role? */
function canEditRole(me, role) {
  if (role.fixed) return false;
  if (role.key === me.role) return false; // rule 4
  return isOwner(me) || holds(me, role.perms);
}

/** Permissions shown on the Roles page, grouped by module (module switched off = shown greyed). */
function catalogue(modulesOn) {
  return MODULES.map((m) => ({
    key: m.key, label: m.label, on: modulesOn ? modulesOn.has(m.key) : true,
    perms: Object.entries(m.perms).filter(([p]) => ORG_PERMS.includes(p)).map(([p, label]) => ({ key: p, label })),
  })).filter((g) => g.perms.length);
}

function checkPerms(me, perms) {
  const unknown = perms.filter((p) => !ORG_PERMS.includes(p));
  if (unknown.length) throw new HttpError(422, `Unknown permission: ${unknown.join(', ')}`);
  if (!isOwner(me)) {
    const extra = perms.filter((p) => !SELF(p) && !me.perms.has(p));
    if (extra.length) throw new HttpError(403, 'You can only give permissions you have yourself.');
  }
}

/** Save a built-in role's changes or a custom role. Returns the saved role. */
async function save(t, orgId, me, { key, label, perms, scope }) {
  perms = [...new Set(perms || [])];
  label = String(label || '').trim().slice(0, 60);
  if (scope && !['all', 'own_sites'].includes(scope)) throw new HttpError(422, 'Unknown scope.');
  checkPerms(me, perms);
  if (key) {
    const current = await find(t, orgId, key);
    if (!current) throw new HttpError(404, 'Role not found.');
    if (!canEditRole(me, current)) throw new HttpError(403, current.fixed ? `${current.label} cannot be changed.` : 'You cannot change this role.');
    if (!label) label = current.label;
    if (current.kind === 'builtin') {
      const base = defaultPerms(key);
      const row = { org_id: orgId, key, kind: 'builtin', label, added: perms.filter((p) => !base.includes(p)), removed: base.filter((p) => !perms.includes(p)), scope: scope || null, updated_at: t.fn.now() };
      await t('org_roles').insert(row).onConflict(['org_id', 'key']).merge(['label', 'added', 'removed', 'scope', 'updated_at']);
    } else {
      await t('org_roles').where({ org_id: orgId, key }).update({ label, added: perms, scope: scope || 'all', updated_at: t.fn.now() });
    }
    return find(t, orgId, key);
  }
  if (!label) throw new HttpError(422, 'Give the role a name.');
  const taken = (await list(t, orgId)).some((r) => r.label.toLowerCase() === label.toLowerCase());
  if (taken) throw new HttpError(422, 'A role with this name already exists.');
  const newKey = `c_${crypto.randomBytes(5).toString('hex')}`;
  await t('org_roles').insert({ org_id: orgId, key: newKey, kind: 'custom', label, added: perms, scope: scope || 'all' });
  return find(t, orgId, newKey);
}

/** Built-in role back to defaults, or delete a custom role that nobody has. */
async function reset(t, orgId, me, key) {
  const role = await find(t, orgId, key);
  if (!role) throw new HttpError(404, 'Role not found.');
  if (!canEditRole(me, role)) throw new HttpError(403, 'You cannot change this role.');
  if (role.kind === 'custom') {
    const users = await t('users').where({ org_id: orgId, role: key }).count('* as n').first();
    if (Number(users.n)) throw new HttpError(409, `${Number(users.n)} user(s) still have this role. Give them another role first.`);
  }
  await t('org_roles').where({ org_id: orgId, key }).del();
  return role;
}

/** Role keys in this company that hold a permission (e.g. who gets time clock alerts). */
async function keysWith(t, orgId, perm) {
  return (await list(t, orgId)).filter((r) => r.perms.has(perm)).map((r) => r.key);
}

module.exports = {
  ORG_PERMS, OWNER, build, list, find, canGive, canManageUser, canEditRole, catalogue, save, reset, keysWith, defaultPerms, permModule,
};
