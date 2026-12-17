import { describe, it, expect } from 'vitest';
const { can, menuFor } = require('../../src/policy');
const { assignableRoles } = require('../../src/config/roles');

const u = (role) => ({ role, active: true });

describe('can() policy', () => {
  it('officers and supervisors never see rates or payroll', () => {
    for (const r of ['scheduling_officer', 'supervisor', 'guard']) {
      expect(can(u(r), 'rates.view')).toBe(false);
      expect(can(u(r), 'payroll.view')).toBe(false);
    }
    expect(can(u('org_admin'), 'rates.view')).toBe(true);
  });
  it('inactive users can do nothing', () => {
    expect(can({ role: 'org_owner', active: false }, 'dashboard.view')).toBe(false);
  });
  it('unknown permissions fail loudly', () => {
    expect(() => can(u('org_owner'), 'nope.typo')).toThrow(/Unknown permission/);
  });
  it('the menu is built from the same map', () => {
    const officer = menuFor(u('scheduling_officer')).map((i) => i.href);
    expect(officer).toContain('/schedule');
    expect(officer).not.toContain('/users');
    expect(officer).not.toContain('/positions');
    expect(menuFor(u('guard')).map((i) => i.href)).toEqual(['/me']);
    expect(menuFor(u('platform_owner')).map((i) => i.href)).toEqual(['/platform/orgs', '/platform/plans']);
  });
  it('nobody gives a role with more than they have', () => {
    // Admin has everything except company settings: any role but Owner.
    expect(assignableRoles(u('org_admin')).map((r) => r.key)).toEqual(['org_admin', 'account_manager', 'scheduling_officer', 'payroll', 'supervisor', 'guard']);
    expect(assignableRoles(u('org_owner')).map((r) => r.key)).toContain('org_owner');
    expect(assignableRoles(u('scheduling_officer')).map((r) => r.key)).toEqual(['scheduling_officer', 'supervisor', 'guard']); // (schedulers have no Users page by default)
  });
});
