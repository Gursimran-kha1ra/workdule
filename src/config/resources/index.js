'use strict';
// Resource definitions for the CRUD factory. Adding a simple "list / add / edit / delete" area
// is one entry here plus one line in config/nav.js and config/permissions.js.
//
// Field keys: name, label, type (text|email|tel|textarea|select|money|number|date|color|checkbox|password),
//   schema (zod), list (true or a column key to show in the table), perm (who can SEE it),
//   editPerm (who can CHANGE it), only ('create'|'edit'), options (array or async fn(req)), help.
const f = require('../../validators/fields');
const m = require('../../models');
const { assignableRoles } = require('../roles');
const rolesSvc = require('../../services/roles');
const { hashPassword } = require('../../services/authService');
const { can } = require('../../policy');
const { withOrg } = require('../../db/tenant');
const { HttpError } = require('../../utils/errors');
const features = require('../features');
const resets = require('../../services/passwordReset');
const crypto = require('node:crypto');

const statusOptions = [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }];

const clients = {
  path: 'clients', label: 'Client', labelPlural: 'Clients', icon: 'building', model: m.clients,
  perms: { view: 'clients.view', manage: 'clients.manage' },
  inactiveHint: 'Untick "Active" instead.',
  fields: [
    { name: 'name', label: 'Name', type: 'text', list: true, required: true, schema: f.text(120) },
    { name: 'contact_name', label: 'Contact person', type: 'text', list: true, schema: f.optText(120) },
    { name: 'phone', label: 'Phone', type: 'tel', list: true, schema: f.phone() },
    { name: 'email', label: 'Email', type: 'email', schema: f.optEmail() },
    { name: 'billing_notes', label: 'Billing notes', type: 'textarea', perm: 'rates.view', schema: f.optText(2000) },
    { name: 'active', label: 'Active', type: 'checkbox', list: true, schema: f.bool() },
  ],
  defaults: () => ({ active: true }),
};

const sites = {
  path: 'sites', label: 'Site', labelPlural: 'Sites', icon: 'geo-alt', model: m.sites,
  perms: { view: 'sites.view', manage: 'sites.manage' },
  inactiveHint: 'Untick "Active" instead.',
  fields: [
    { name: 'name', label: 'Site name', type: 'text', list: true, required: true, schema: f.text(120) },
    { name: 'client_id', label: 'Client', type: 'select', list: 'client_name', required: true, schema: f.ref(),
      options: (req) => m.clients.forOrg(req.org.id).options('name') },
    { name: 'address', label: 'Address', type: 'text', list: true, schema: f.optText(200) },
    { name: 'pay_rate', label: 'Guard pay rate', type: 'money', list: true, perm: 'rates.view', editPerm: 'rates.edit', schema: f.money(),
      help: 'Per hour. A shift pays the higher of this and the guard\'s own rate.' },
    { name: 'bill_rate', label: 'Client bill rate', type: 'money', list: true, perm: 'rates.view', editPerm: 'rates.edit', schema: f.money() },
    { name: 'post_orders', label: 'Post orders', type: 'textarea', rows: 8, schema: f.optText(10000), help: 'Shown in every shift at this site.' },
    { name: 'active', label: 'Active', type: 'checkbox', list: true, schema: f.bool() },
    // Clock-in location: drawn by the location picker below the form fields.
    { name: 'latitude', custom: true, schema: f.coord(-90, 90) },
    { name: 'longitude', custom: true, schema: f.coord(-180, 180) },
    { name: 'geofence_radius_m', custom: true, schema: f.int(10, 50, 50) },
    { name: 'location_source', custom: true, schema: f.optText(20) },
    { name: 'has_location', label: 'Clock-in location', list: true, virtual: true },
  ],
  list: (repo) => repo.allWithClient().then((rows) => rows.map((r) => ({ ...r, has_location: r.latitude != null ? `Set (${r.geofence_radius_m} m)` : null }))),
  formExtra: 'partials/ui/location-picker',
  formAssets: { css: ['/vendor/leaflet/leaflet.css'], scripts: ['/vendor/leaflet/leaflet.js'], modules: ['/js/features/site-map.js'] },
  defaults: () => ({ active: true, geofence_radius_m: 50 }),
  async beforeSave(data) {
    if ((data.latitude == null) !== (data.longitude == null)) throw new HttpError(422, 'Set both latitude and longitude, or neither.');
    return { ...data, location_source: data.latitude == null ? null : (['geocoded', 'device', 'map', 'manual'].includes(data.location_source) ? data.location_source : 'manual') };
  },
};

const positions = {
  path: 'positions', label: 'Position', labelPlural: 'Positions', icon: 'tags', model: m.positions,
  perms: { view: 'positions.manage', manage: 'positions.manage' },
  uniqueField: 'code',
  fields: [
    { name: 'name', label: 'Name', type: 'text', list: true, required: true, schema: f.text(80) },
    { name: 'code', label: 'Code', type: 'text', list: true, required: true, schema: f.text(20).regex(/^[A-Z0-9_]+$/, 'Capitals, digits and _ only'),
      help: 'Short key used by the roster importer, e.g. D1, N2, SHOW.' },
    { name: 'color', label: 'Colour', type: 'color', list: true, schema: f.color() },
    { name: 'group_name', label: 'Group', type: 'text', list: true, schema: f.optText(60), help: 'e.g. 1st 24/7, Events' },
    { name: 'counts_for_coverage', label: 'Counts as site coverage', type: 'checkbox', list: true, schema: f.bool(),
      help: 'Untick for show calls and other event staffing.' },
    { name: 'sort', label: 'Sort order', type: 'number', schema: f.int(0, 10000) },
    { name: 'active', label: 'Active', type: 'checkbox', list: true, schema: f.bool() },
  ],
  defaults: () => ({ color: '#2563eb', counts_for_coverage: true, sort: 100, active: true }),
};

const teams = {
  path: 'teams', label: 'Team', labelPlural: 'Teams', icon: 'diagram-3', model: m.teams,
  perms: { view: 'teams.manage', manage: 'teams.manage' },
  fields: [
    { name: 'name', label: 'Name', type: 'text', list: true, required: true, schema: f.text(80) },
    { name: 'sort', label: 'Sort order', type: 'number', list: true, schema: f.int(0, 10000) },
  ],
  defaults: () => ({ sort: 100 }),
};

const guards = {
  path: 'guards', label: 'Guard', labelPlural: 'People', icon: 'people', model: m.guards,
  perms: { view: 'guards.view', manage: 'guards.manage' },
  list: (repo) => repo.allWithTeam(),
  inactiveHint: 'Set the status to Inactive instead.',
  fields: [
    { name: 'name', label: 'Name', type: 'text', list: true, required: true, schema: f.text(120) },
    { name: 'phone', label: 'Phone (WhatsApp)', type: 'tel', list: true, schema: f.phone() },
    { name: 'email', label: 'Email', type: 'email', schema: f.optEmail() },
    { name: 'employee_no', label: 'Employee no.', type: 'text', list: true, schema: f.optText(40), help: 'Matches paystub file names later.' },
    { name: 'team_id', label: 'Team', type: 'select', list: 'team_name', schema: f.optRef(), options: (req) => m.teams.forOrg(req.org.id).options('name') },
    { name: 'status', label: 'Status', type: 'select', list: true, required: true, schema: f.oneOf(['active', 'inactive']), options: statusOptions },
    { name: 'licence_no', label: 'Security licence no.', type: 'text', schema: f.optText(40) },
    { name: 'licence_expiry', label: 'Licence expiry', type: 'date', list: true, schema: f.date() },
    { name: 'notes', label: 'Notes', type: 'textarea', schema: f.optText(4000) },
  ],
  defaults: () => ({ status: 'active' }),
  recordLinks: (row, req) => [
    can(req.user, 'availability.view') && { href: `/guards/${row.id}/availability`, label: "Can't work", icon: 'calendar-x' },
    can(req.user, 'rates.view') && { href: `/guards/${row.id}/rates`, label: 'Pay rates', icon: 'cash-coin' },
  ],
};

const users = {
  path: 'users', label: 'User', labelPlural: 'Users', icon: 'person-lock', model: m.users,
  perms: { view: 'users.manage', manage: 'users.manage' },
  uniqueField: 'email',
  fields: [
    { name: 'name', label: 'Name', type: 'text', list: true, required: true, schema: f.text(120) },
    { name: 'email', label: 'Email (login)', type: 'email', list: true, required: true, schema: f.email() },
    { name: 'role', label: 'Role', type: 'select', list: true, required: true,
      schema: f.text(41), options: (req) => assignableRoles(req.user).map((r) => ({ value: r.key, label: r.label })),
      help: 'Only roles with permissions you have yourself are listed. Roles are set up on the Roles page.' },
    { name: 'guard_id', label: 'Linked guard record', type: 'select', schema: f.optRef(), help: 'Needed for Guard and Supervisor logins.',
      options: (req) => m.guards.forOrg(req.org.id).options('name') },
    { name: 'password', label: 'Temporary password', type: 'password', only: 'create', required: true, schema: f.password(),
      when: () => !features.userInvites,
      help: 'At least 12 characters. Ask the person to change it with "Forgot password".' },
    { name: 'site_ids', label: 'Supervises these sites', type: 'checkboxes', virtual: true, schema: f.refs(),
      help: 'Only for roles limited to their own sites (Supervisor by default): they manage shifts at these sites.',
      options: (req) => m.sites.forOrg(req.org.id).options('name') },
    { name: 'active', label: 'Active', type: 'checkbox', list: true, schema: f.bool() },
  ],
  defaults: () => ({ active: true, role: 'guard' }),
  async afterLoad(row, req) {
    row.site_ids = await withOrg(req.org.id, (t) => t('site_supervisors').where({ org_id: req.org.id, user_id: row.id }).pluck('site_id'));
    return row;
  },
  async afterSave(row, data, { req, mode }) {
    if (mode === 'create' && features.userInvites) {
      await resets.sendInvite({ org: req.org, user: row, baseUrl: `${req.protocol}://${req.get('host')}`, byUserId: req.user.id, ip: req.ip });
    }
    const ids = req.user.orgRoles?.[row.role]?.scope === 'own_sites' ? data.site_ids || [] : [];
    await withOrg(req.org.id, async (t) => {
      await t('site_supervisors').where({ org_id: req.org.id, user_id: row.id }).del();
      if (ids.length) await t('site_supervisors').insert(ids.map((site_id) => ({ org_id: req.org.id, site_id, user_id: row.id })));
    });
  },
  recordLinks: (row) => [
    row.mfa_enabled_at && { href: `/users/${row.id}/mfa-reset`, label: 'Reset two-step login', icon: 'shield-x' },
    features.userInvites && !row.last_login_at && { href: `/users/${row.id}/invite`, label: 'Send invite again', icon: 'envelope' },
  ],
  // Nobody changes a user whose role has more than they have, nor themselves (no lock-out).
  canEdit: (me, row) => rolesSvc.canManageUser(me, row, me.orgRoles?.[row.role] ?? rolesSvc.build(row.role)),
  savedMessage: (mode) => (mode === 'create' && features.userInvites ? 'User added. An invite email with a link to set their password is on its way.' : 'User saved.'),
  async beforeSave(data, { req, record }) {
    const allowed = assignableRoles(req.user).map((r) => r.key);
    if (!allowed.includes(data.role)) throw new HttpError(403, 'You cannot give that role.');
    // The company must always keep an active Owner.
    if (record?.role === rolesSvc.OWNER && (data.role !== rolesSvc.OWNER || data.active === false)) {
      const others = await withOrg(req.org.id, (t) => t('users').where({ org_id: req.org.id, role: rolesSvc.OWNER, active: true }).whereNot({ id: record.id }).count('* as n').first());
      if (!Number(others.n)) throw new HttpError(409, 'This is the only active Owner. Make someone else Owner first.');
    }
    const ids = data.site_ids || [];
    if (ids.length) {
      const valid = await withOrg(req.org.id, (t) => t('sites').where({ org_id: req.org.id }).whereIn('id', ids).pluck('id'));
      if (valid.length !== new Set(ids).size) throw new HttpError(422, 'One of the chosen sites is not in your organization.');
    }
    const out = { ...data, site_ids: [...new Set(ids)] };
    if (out.password) { out.password_hash = await hashPassword(out.password); delete out.password; }
    // Invites on: the account gets an unguessable placeholder until the person sets their own password.
    if (!out.password_hash && !record && features.userInvites) out.password_hash = await hashPassword(crypto.randomBytes(32).toString('hex'));
    return out;
  },
};

module.exports = { clients, sites, positions, teams, guards, users };
