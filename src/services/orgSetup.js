'use strict';
// Creates a real organization (and optionally the platform owner) on a live database.
// Used by scripts/prod-setup.js. Unlike the seeds, it never wipes anything and adds no demo data.
//
// Works on hosted databases where the database user cannot bypass row-level security:
// every insert happens inside a transaction with app.org_id (or app.platform) set, so the
// normal policies allow it. Pass a knex transaction in.
const crypto = require('node:crypto');
const { hashPassword } = require('./authService');
const POSITIONS = require('../../db/seed-data/positions.default');
const IMPORT_RULES = require('../../db/seed-data/import-rules.default');

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const RESERVED = new Set(['www', 'app', 'api', 'admin', 'platform', 'mail', 'static']);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAY_CYCLES = ['weekly', 'biweekly', 'semi_monthly', 'monthly'];

const newPassword = () => crypto.randomBytes(12).toString('base64url'); // 16 characters

function validTimezone(tz) {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

/** Checks the options; returns a list of problems in plain words (empty = fine). */
function validate(o) {
  const p = [];
  if (!SLUG.test(o.slug || '') || RESERVED.has(o.slug)) p.push('slug: 3-40 lower-case letters, digits or dashes (e.g. transworld), not www/app/api/admin/platform/mail/static');
  if (!String(o.name || '').trim()) p.push('name: the company name is required');
  if (!validTimezone(o.timezone)) p.push(`timezone: "${o.timezone}" is not a valid time zone (e.g. America/Vancouver)`);
  if (o.payCycle && !PAY_CYCLES.includes(o.payCycle)) p.push(`pay-cycle: one of ${PAY_CYCLES.join(', ')}`);
  if (!EMAIL.test(o.adminEmail || '')) p.push('admin-email: a valid email address is required');
  if (!String(o.adminName || '').trim()) p.push('admin-name: the admin\'s name is required');
  if (o.platformEmail && !EMAIL.test(o.platformEmail)) p.push('platform-email: not a valid email address');
  if (o.plan && !require('../config/plans').PLANS[o.plan]) p.push(`plan: one of ${Object.keys(require('../config/plans').PLANS).join(', ')}`);
  return p;
}

/**
 * opts: { slug, name, timezone, payCycle?, plan?, adminEmail, adminName, template?, by? }
 * template: optional config (like db/seed-data/transworld.js) supplying brand colour, client,
 * sites, teams and name aliases. Shifts, demo users and roster data are never copied.
 * Returns { org, admin: { email, password } }.
 */
async function setupOrganization(trx, opts) {
  const problems = validate(opts);
  if (problems.length) throw new Error(`Cannot create the organization:\n  - ${problems.join('\n  - ')}`);
  const tpl = opts.template || {};
  const slug = opts.slug;
  const email = opts.adminEmail.trim().toLowerCase();

  const exists = await trx('organizations').where({ slug }).first();
  if (exists) throw new Error(`An organization with the address "${slug}" already exists. Nothing was changed.`);

  const [org] = await trx('organizations').insert({
    slug, name: opts.name.trim(), timezone: opts.timezone,
    pay_cycle: opts.payCycle || tpl.org?.pay_cycle || 'semi_monthly',
    plan: opts.plan || 'basic',
    ...(tpl.org?.brand_color ? { brand_color: tpl.org.brand_color } : {}),
    settings: JSON.stringify({ importRules: IMPORT_RULES, nameAliases: tpl.aliases || {}, weekStartsOn: 1 }),
  }).returning('*');

  // From here on, row-level security allows only this organization's rows.
  await trx.raw("select set_config('app.org_id', ?, true)", [org.id]);

  await trx('positions').insert(POSITIONS.map((p) => ({ ...p, org_id: org.id })));
  const teams = tpl.teams || ['Site security'];
  await trx('teams').insert(teams.map((name, i) => ({ org_id: org.id, name, sort: (i + 1) * 10 })));
  if (tpl.client) {
    const [client] = await trx('clients').insert({ org_id: org.id, name: tpl.client.name }).returning('*');
    for (const s of tpl.sites || []) await trx('sites').insert({ org_id: org.id, client_id: client.id, ...s });
  }

  const password = newPassword();
  await trx('users').insert({
    org_id: org.id, email, name: opts.adminName.trim(), role: 'org_owner', password_hash: await hashPassword(password),
  });
  await trx('audit_log').insert({ org_id: org.id, action: 'org.created', entity: 'organizations', entity_id: org.id, meta: JSON.stringify({ by: opts.by || 'prod-setup', plan: opts.plan || 'basic' }) });
  await trx.raw("select set_config('app.org_id', '', true)");
  return { org, admin: { email, password } };
}

/** Platform owner (sees the organization list and counts only). Skips if the email exists. */
async function setupPlatformOwner(trx, { email, name = 'Workdule Ops' }) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL.test(e)) throw new Error('platform-email: not a valid email address');
  await trx.raw("select set_config('app.platform', 'on', true)");
  const exists = await trx('users').whereNull('org_id').where({ email: e }).first();
  let password = null;
  if (!exists) {
    password = newPassword();
    await trx('users').insert({ org_id: null, email: e, name, role: 'platform_owner', password_hash: await hashPassword(password) });
  }
  await trx.raw("select set_config('app.platform', '', true)");
  return { email: e, password, existed: Boolean(exists) };
}

module.exports = { setupOrganization, setupPlatformOwner, validate };
