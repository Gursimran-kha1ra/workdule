'use strict';
// Noorix Labs control panel (root domain, platform owner only): companies, plans, module switches,
// suspend / reactivate, and new companies with their Owner login. It never shows guards' personal
// data or pay: only counts.
const db = require('../db/knex');
const m = require('../models');
const { MODULES, byKey: MODULE } = require('../modules');
const { PLANS } = require('../config/plans');
const { enabledModules } = require('../services/modules');
const { setupOrganization } = require('../services/orgSetup');
const { audit } = require('../services/audit');
const { clearOrgCache, orgUrl } = require('../middleware/tenant');
const { isUuid } = require('../db/tenant');
const { HttpError, notFound } = require('../utils/errors');

const PAY_CYCLES = [['semi_monthly', 'Twice a month'], ['biweekly', 'Every 2 weeks'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];

async function loadOrg(req) {
  if (!isUuid(req.params.id)) throw notFound('Company');
  const org = await m.organizations.findById(req.params.id);
  if (!org) throw notFound('Company');
  return org;
}
const log = (req, action, org, meta) => audit({ userId: req.user.id, action, entity: 'organizations', entityId: org.id, meta: { org: org.slug, ...meta }, ip: req.ip });

function newForm(req, res, { values = {}, problems = [], status = 200 } = {}) {
  res.status(status).render('pages/platform/new', {
    title: 'New company', values: { timezone: 'America/Vancouver', payCycle: 'semi_monthly', plan: 'basic', ...values }, problems,
    plans: Object.values(PLANS), payCycles: PAY_CYCLES,
  });
}

module.exports = {
  async list(req, res) {
    const [orgs, stats] = await Promise.all([m.organizations.list(), m.organizations.stats()]);
    const byOrg = Object.fromEntries(stats.map((s) => [s.org_id, s]));
    res.render('pages/platform/orgs', {
      title: 'Companies',
      orgs: orgs.map((o) => ({ ...o, stats: byOrg[o.id] || {}, planLabel: PLANS[o.plan]?.label || o.plan, overrides: Object.keys(o.modules || {}).length })),
    });
  },

  async show(req, res) {
    const org = await loadOrg(req);
    const stats = (await m.organizations.stats()).find((s) => s.org_id === org.id) || {};
    const on = enabledModules(org);
    const inPlan = new Set(PLANS[org.plan]?.modules || []);
    const modules = MODULES.map((mod) => ({
      ...mod, on: on.has(mod.key), inPlan: inPlan.has(mod.key),
      setting: mod.core ? 'core' : org.modules?.[mod.key] === true ? 'on' : org.modules?.[mod.key] === false ? 'off' : 'plan',
    }));
    const history = await db.transaction(async (t) => {
      await t.raw("select set_config('app.platform', 'on', true)");
      return t('audit_log').whereNull('org_id').where({ entity: 'organizations', entity_id: org.id }).orderBy('at', 'desc').limit(15);
    });
    res.render('pages/platform/org', { title: org.name, o: org, stats, modules, plans: Object.values(PLANS), history, loginUrl: orgUrl(req, org.slug) });
  },

  newForm: (req, res) => newForm(req, res),

  async create(req, res) {
    const b = req.body;
    const values = {
      name: String(b.name || '').trim(), slug: String(b.slug || '').trim().toLowerCase(), timezone: String(b.timezone || '').trim(),
      payCycle: b.payCycle, plan: b.plan, adminName: String(b.adminName || '').trim(), adminEmail: String(b.adminEmail || '').trim(),
    };
    let result;
    try {
      result = await db.transaction((trx) => setupOrganization(trx, { ...values, by: 'norix-panel' }));
    } catch (e) {
      const problems = e.message.split('\n').map((l) => l.replace(/^\s*-\s*/, '')).filter((l) => l && !l.startsWith('Cannot create'));
      return newForm(req, res, { values, problems: problems.length ? problems : [e.message], status: 422 });
    }
    await log(req, 'org.created', result.org, { plan: values.plan, owner: result.admin.email });
    clearOrgCache();
    // The Owner's first password is shown once, here. It is not stored anywhere readable.
    res.set('Cache-Control', 'no-store');
    res.render('pages/platform/created', { title: 'Company created', o: result.org, admin: result.admin, loginUrl: orgUrl(req, result.org.slug) });
  },

  async setPlan(req, res) {
    const org = await loadOrg(req);
    const plan = String(req.body.plan || '');
    if (!PLANS[plan]) throw new HttpError(422, 'Unknown plan.');
    await db('organizations').where({ id: org.id }).update({ plan, updated_at: db.fn.now() });
    await log(req, 'org.plan', org, { from: org.plan, to: plan });
    clearOrgCache();
    req.flash('success', `${org.name} is now on ${PLANS[plan].label}.`);
    res.redirect(`/platform/orgs/${org.id}`);
  },

  /** One module: 'plan' (follow the plan), 'on' or 'off'. Switching off never deletes data. */
  async setModule(req, res) {
    const org = await loadOrg(req);
    const mod = MODULE[req.params.module];
    if (!mod || mod.core) throw new HttpError(422, 'This module cannot be switched.');
    const to = String(req.body.setting || '');
    if (!['plan', 'on', 'off'].includes(to)) throw new HttpError(422, 'Choose plan, on or off.');
    const next = { ...(org.modules || {}) };
    if (to === 'plan') delete next[mod.key]; else next[mod.key] = to === 'on';
    await db('organizations').where({ id: org.id }).update({ modules: JSON.stringify(next), updated_at: db.fn.now() });
    await log(req, 'org.module', org, { module: mod.key, from: org.modules?.[mod.key] ?? 'plan', to });
    clearOrgCache();
    const on = enabledModules({ ...org, modules: next }).has(mod.key);
    req.flash('success', `${mod.label}: ${on ? 'on' : 'off'} for ${org.name}.${on ? '' : ' Nothing was deleted; switching it on again brings everything back.'}`);
    res.redirect(`/platform/orgs/${org.id}`);
  },

  async setStatus(req, res) {
    const org = await loadOrg(req);
    const status = req.body.status === 'suspended' ? 'suspended' : 'active';
    if (status === 'suspended' && String(req.body.confirm || '').trim() !== org.slug) {
      req.flash('danger', `Type the company address "${org.slug}" to confirm suspending it.`);
      return res.redirect(`/platform/orgs/${org.id}`);
    }
    await db('organizations').where({ id: org.id }).update({ status, updated_at: db.fn.now() });
    await log(req, status === 'suspended' ? 'org.suspended' : 'org.reactivated', org, {});
    clearOrgCache();
    req.flash('success', status === 'suspended' ? `${org.name} is suspended: nobody there can sign in. Their data is kept.` : `${org.name} is active again.`);
    res.redirect(`/platform/orgs/${org.id}`);
  },

  plans(req, res) {
    res.render('pages/platform/plans', { title: 'Plans and modules', plans: Object.values(PLANS), modules: MODULES });
  },
};
