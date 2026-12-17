'use strict';
// Roles page: a company adjusts the built-in roles and makes its own (e.g. "HR").
// All rules live in services/roles.js; this file only reads forms and renders.
const { withOrg } = require('../db/tenant');
const roles = require('../services/roles');
const { audit } = require('../services/audit');
const { HttpError } = require('../utils/errors');

const KEY = /^[a-z][a-z0-9_]{1,40}$/;
const permsFrom = (body) => [].concat(body.perms || []).map(String);

async function page(req, res) {
  const all = await withOrg(req.org.id, async (t) => {
    const list = await roles.list(t, req.org.id);
    const counts = await t('users').where({ org_id: req.org.id, active: true }).groupBy('role').select('role').count('* as n');
    const byRole = Object.fromEntries(counts.map((c) => [c.role, Number(c.n)]));
    return list.map((r) => ({ ...r, users: byRole[r.key] || 0, editable: roles.canEditRole(req.user, r) }));
  });
  res.render('pages/roles/index', { title: 'Roles', roles: all, groups: roles.catalogue(req.user.modules) });
}

async function form(req, res, { role = null, values = null, error = null, status = 200 } = {}) {
  const v = values || { label: role?.label || '', scope: role?.scope || 'all', perms: role ? [...role.perms] : [] };
  res.status(status).render('pages/roles/form', {
    title: role ? `Role: ${role.label}` : 'New role', role, values: { ...v, perms: new Set(v.perms) }, error,
    groups: roles.catalogue(req.user.modules), mine: req.user.perms, isOwner: req.user.role === roles.OWNER,
  });
}

async function load(req) {
  if (!KEY.test(req.params.key || '')) throw new HttpError(404, 'Role not found.');
  const role = await withOrg(req.org.id, (t) => roles.find(t, req.org.id, req.params.key));
  if (!role) throw new HttpError(404, 'Role not found.');
  return role;
}

async function save(req, res, key) {
  const input = { key, label: req.body.label, perms: permsFrom(req.body), scope: req.body.scope };
  try {
    const role = await withOrg(req.org.id, (t) => roles.save(t, req.org.id, req.user, input));
    await audit({ orgId: req.org.id, userId: req.user.id, action: key ? 'role.update' : 'role.create', entity: 'org_roles', meta: { key: role.key, label: role.label, perms: [...role.perms], scope: role.scope }, ip: req.ip });
    req.flash('success', `Role "${role.label}" saved.`);
    res.redirect('/roles');
  } catch (e) {
    if (!(e instanceof HttpError) || e.status === 404) throw e;
    if (e.status === 403 && key) throw e;
    const role = key ? await load(req) : null;
    return form(req, res, { role, values: input, error: e.message, status: e.status });
  }
}

module.exports = {
  index: page,
  newForm: (req, res) => form(req, res),
  editForm: async (req, res) => {
    const role = await load(req);
    if (!roles.canEditRole(req.user, role)) throw new HttpError(403, role.fixed ? `${role.label} cannot be changed.` : 'You cannot change this role.');
    return form(req, res, { role });
  },
  create: (req, res) => save(req, res, null),
  update: async (req, res) => { await load(req); return save(req, res, req.params.key); },
  reset: async (req, res) => {
    await load(req);
    try {
      const role = await withOrg(req.org.id, (t) => roles.reset(t, req.org.id, req.user, req.params.key));
      await audit({ orgId: req.org.id, userId: req.user.id, action: role.kind === 'custom' ? 'role.delete' : 'role.reset', entity: 'org_roles', meta: { key: role.key, label: role.label }, ip: req.ip });
      req.flash('success', role.kind === 'custom' ? `Role "${role.label}" deleted.` : `Role "${role.label}" is back to the default permissions.`);
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 409) throw e;
      req.flash('danger', e.message);
    }
    res.redirect('/roles');
  },
};
