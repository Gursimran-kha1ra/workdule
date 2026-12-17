import { describe, it, expect } from 'vitest';
const PERMISSIONS = require('../../src/config/permissions');
const { MODULES, permModule } = require('../../src/modules');
const { PLANS } = require('../../src/config/plans');
const { enabledModules, permAllowed } = require('../../src/services/modules');
const roles = require('../../src/services/roles');
const { can } = require('../../src/policy');

describe('module registry', () => {
  it('every company permission belongs to exactly one module; every module permission exists', () => {
    for (const p of Object.keys(PERMISSIONS)) {
      if (p.startsWith('platform.')) expect(permModule[p], p).toBeUndefined();
      else expect(permModule[p], `${p} has no module (add it to a src/modules/*/module.js)`).toBeTruthy();
    }
    for (const m of MODULES) for (const p of Object.keys(m.perms)) expect(PERMISSIONS[p], `${m.key}: ${p}`).toBeTruthy();
  });
  it('basic has the basic modules, premium has all; core is always on', () => {
    expect(PLANS.basic.modules).not.toContain('google_maps');
    expect(PLANS.premium.modules).toContain('google_maps');
    const allOff = Object.fromEntries(MODULES.map((m) => [m.key, false]));
    expect([...enabledModules({ plan: 'basic', modules: allOff })]).toEqual(['core']);
  });
  it('per-company switches override the plan both ways; unknown keys are ignored', () => {
    const on = enabledModules({ plan: 'basic', modules: { google_maps: true, payroll: false, nope: true } });
    expect(on.has('google_maps')).toBe(true);
    expect(on.has('payroll')).toBe(false);
    expect(on.has('timeclock')).toBe(true);
    expect(on.has('nope')).toBe(false);
  });
  it.each(MODULES.filter((m) => !m.core).map((m) => [m.key]))('switching %s off blocks only its own permissions', (key) => {
    const mods = enabledModules({ plan: 'premium', modules: { [key]: false } });
    for (const p of Object.keys(PERMISSIONS)) {
      expect(permAllowed(mods, p), p).toBe(permModule[p] !== key);
    }
    const owner = { role: 'org_owner', active: true, modules: mods, perms: roles.build('org_owner').perms };
    for (const p of Object.keys(MODULES.find((m) => m.key === key).perms)) expect(can(owner, p)).toBe(false);
    expect(can(owner, 'schedule.view')).toBe(true);
  });
});

describe('company roles', () => {
  const me = (key, extra = {}) => ({ id: 'me', role: key, active: true, perms: roles.build(key).perms, ...extra });
  it('Owner has every office permission (not the guard phone pages) and cannot be edited; Guard is fixed', () => {
    const o = roles.build('org_owner');
    expect([...o.perms].sort()).toEqual(roles.ORG_PERMS.filter((p) => !p.startsWith('me.')).sort());
    expect(o.perms).toEqual(new Set(roles.defaultPerms('org_owner'))); // same as the default map
    expect(roles.canEditRole(me('org_owner'), o)).toBe(false);
    expect(roles.canEditRole(me('org_owner'), roles.build('guard'))).toBe(false);
    expect(roles.build('guard', { added: ['payroll.view'], removed: ['me.view'] }).perms).toEqual(roles.build('guard').perms);
  });
  it('company changes to a built-in role apply on top of the defaults', () => {
    const r = roles.build('account_manager', { label: 'Sales', added: ['payroll.view'], removed: ['rates.edit'] });
    expect(r.label).toBe('Sales');
    expect(r.perms.has('payroll.view')).toBe(true);
    expect(r.perms.has('rates.edit')).toBe(false);
    expect(r.perms.has('clients.manage')).toBe(true);
  });
  it('an unknown or deleted custom role gives no access', () => {
    expect(roles.build('c_gone')).toBeNull();
    const u = { role: 'c_gone', active: true, perms: new Set() };
    expect(can(u, 'schedule.view')).toBe(false);
  });
  it('nobody gives or edits a role with more than they have; nobody edits their own role', () => {
    const hr = { key: 'c_hr', label: 'HR', fixed: false, perms: new Set(['users.manage', 'guards.view']) };
    const sched = me('scheduling_officer');
    expect(roles.canGive(sched, hr)).toBe(false); // scheduler lacks users.manage
    expect(roles.canGive(me('org_admin'), hr)).toBe(true);
    expect(roles.canGive(me('org_admin'), roles.build('org_owner'))).toBe(false);
    expect(roles.canGive(me('org_owner'), roles.build('org_owner'))).toBe(true);
    expect(roles.canEditRole(me('org_admin'), roles.build('org_admin'))).toBe(false); // own role
    expect(roles.canEditRole(me('org_admin'), roles.build('account_manager'))).toBe(true);
    expect(roles.canManageUser(me('org_owner'), { id: 'me' }, roles.build('guard'))).toBe(false); // yourself
  });
  it('own-sites scope is a role setting, not a role name', () => {
    const lead = { role: 'c_lead', active: true, scope: 'own_sites', siteIds: ['s1'], perms: new Set(['shifts.edit']) };
    expect(can(lead, 'shifts.edit', { site_id: 's1' })).toBe(true);
    expect(can(lead, 'shifts.edit', { site_id: 's2' })).toBe(false);
  });
});
