import { describe, it, expect } from 'vitest';
const { runChecks } = require('../../src/services/checks');
const { coverage } = require('../../src/services/coverage');
const { dayBlock } = require('../../src/services/summary');
const { normalizePhone, waLink } = require('../../src/adapters/messaging');
const { orgSettings } = require('../../src/config/orgDefaults');

const TZ = 'America/Vancouver';
let n = 0;
const s = (o) => ({ id: `s${++n}`, status: 'published', break_min: 0, site_id: 'site', site_name: 'Main Site', position_name: 'Day 1', counts_for_coverage: true, ...o });
const guards = new Map([
  ['g1', { id: 'g1', name: 'Diya', status: 'active', licence_expiry: '2027-06-01' }],
  ['g2', { id: 'g2', name: 'Charan', status: 'active', licence_expiry: '2026-12-15' }],
  ['g3', { id: 'g3', name: 'Taniya', status: 'inactive', licence_expiry: null }],
]);
const kinds = (issues) => issues.map((i) => `${i.kind}:${i.severity}`).sort();

describe('schedule checks', () => {
  it('double booking is an error; touching shifts are not', () => {
    const issues = runChecks({ tz: TZ, guards, from: '2026-12-21', to: '2026-12-21', shifts: [
      s({ guard_id: 'g1', date: '2026-12-21', start_time: '06:00', end_time: '18:00' }),
      s({ guard_id: 'g1', date: '2026-12-21', start_time: '10:00', end_time: '14:00' }),
    ] });
    expect(kinds(issues)).toContain('overlap:error');
    const ok = runChecks({ tz: TZ, guards, from: '2026-12-21', to: '2026-12-21', shifts: [
      s({ guard_id: 'g1', date: '2026-12-21', start_time: '06:00', end_time: '10:00' }),
      s({ guard_id: 'g1', date: '2026-12-21', start_time: '10:00', end_time: '14:00' }),
    ] });
    expect(kinds(ok).filter((k) => k.startsWith('overlap'))).toEqual([]);
  });

  it('under 8 h rest between stretches is a warning; 8 h exactly is fine', () => {
    const short = runChecks({ tz: TZ, guards, from: '2026-12-21', to: '2026-12-22', shifts: [
      s({ guard_id: 'g1', date: '2026-12-21', start_time: '18:00', end_time: '06:00' }),
      s({ guard_id: 'g1', date: '2026-12-22', start_time: '12:00', end_time: '18:00' }),
    ] });
    expect(short.find((i) => i.kind === 'rest').text).toContain('6 h 00 min rest');
    const fine = runChecks({ tz: TZ, guards, from: '2026-12-21', to: '2026-12-22', shifts: [
      s({ guard_id: 'g1', date: '2026-12-21', start_time: '18:00', end_time: '06:00' }),
      s({ guard_id: 'g1', date: '2026-12-22', start_time: '14:00', end_time: '18:00' }),
    ] });
    expect(fine.filter((i) => i.kind === 'rest')).toEqual([]);
  });

  it('expired licence is an error, expiring within 30 days a warning; inactive guard is an error', () => {
    const issues = runChecks({ tz: TZ, guards, from: '2026-12-01', to: '2026-12-31', shifts: [
      s({ guard_id: 'g2', date: '2026-12-20', start_time: '06:00', end_time: '18:00' }),
      s({ guard_id: 'g2', date: '2026-12-01', start_time: '06:00', end_time: '18:00' }),
      s({ guard_id: 'g3', date: '2026-12-05', start_time: '06:00', end_time: '18:00' }),
    ] });
    expect(kinds(issues)).toEqual(['inactive:error', 'licence:error', 'licence:warning']);
  });

  it('open shifts are info; cancelled shifts are ignored', () => {
    const issues = runChecks({ tz: TZ, guards, from: '2026-12-21', to: '2026-12-21', shifts: [
      s({ guard_id: null, date: '2026-12-21', start_time: '18:00', end_time: '06:00' }),
      s({ guard_id: 'g1', date: '2026-12-21', start_time: '06:00', end_time: '18:00', status: 'cancelled' }),
      s({ guard_id: 'g1', date: '2026-12-21', start_time: '07:00', end_time: '19:00' }),
    ] });
    expect(kinds(issues)).toEqual(['open:info']);
  });
});

describe('coverage', () => {
  const sites = [{ id: 'site', name: 'Main Site' }];
  const req = (o) => ({ site_id: 'site', guards_needed: 1, ...o });
  it('finds the hour a second guard is missing; show calls do not count', () => {
    const { gaps } = coverage({ tz: TZ, sites, from: '2026-12-10', to: '2026-12-10',
      requirements: [req({ date: '2026-12-10', start_time: '06:00', end_time: '06:00' }), req({ date: '2026-12-10', start_time: '17:00', end_time: '06:00' })],
      shifts: [
        s({ guard_id: 'g1', date: '2026-12-10', start_time: '06:00', end_time: '18:00' }),
        s({ guard_id: 'g1', date: '2026-12-10', start_time: '18:00', end_time: '06:00' }),
        s({ guard_id: 'g2', date: '2026-12-10', start_time: '18:00', end_time: '06:00' }),
        s({ guard_id: 'g3', date: '2026-12-10', start_time: '16:00', end_time: '23:00', counts_for_coverage: false }),
      ] });
    expect(gaps).toHaveLength(1);
    const g = gaps[0];
    expect([new Date(g.start).toISOString(), new Date(g.end).toISOString()]).toEqual(['2026-12-11T00:00:00.000Z', '2026-12-11T01:00:00.000Z']);
    expect([g.need, g.have, g.date]).toEqual([2, 1, '2026-12-10']);
  });
});

describe('manager summary', () => {
  const org = { name: 'Trans World Security', timezone: TZ, settings: {} };
  it('matches the handover format', () => {
    const shifts = [
      { date: '2026-12-09', start_time: '06:00', end_time: '18:00', position_code: 'D1', guard_name: 'Gursimran' },
      { date: '2026-12-09', start_time: '18:00', end_time: '06:00', position_code: 'N1', guard_name: 'Samrid' },
      { date: '2026-12-09', start_time: '17:00', end_time: '07:00', position_code: 'EVE', guard_name: 'Jivenjot', description: 'client required until 06:00, extended 1 hour because the manager arrived late' },
      { date: '2026-12-09', start_time: '23:00', end_time: '07:00', position_code: 'OVN', guard_name: 'Manpreet' },
      { date: '2026-12-09', start_time: '14:15', end_time: '22:15', position_code: 'SHOW', guard_name: 'Arman' },
    ];
    expect(dayBlock(org, '2026-12-09', shifts)).toBe([
      'Wed Dec 9',
      '24/7 coverage - Gursimran, Samrid',
      '2nd additional coverage - 17:00 to 07:00 - Jivenjot (client required until 06:00, extended 1 hour because the manager arrived late)',
      'Overnight - Manpreet',
    ].join('\n'));
  });
  it('two evening rows are one stretch: first start to last end', () => {
    const shifts = [
      { date: '2026-12-18', start_time: '18:00', end_time: '23:00', position_code: 'EVE', guard_name: 'Amandeep Kaur' },
      { date: '2026-12-18', start_time: '22:00', end_time: '06:00', position_code: 'EVE', guard_name: 'Aryan' },
    ];
    expect(dayBlock(org, '2026-12-18', shifts)).toBe('Fri Dec 18\n2nd additional coverage - 18:00 to 06:00 - Amandeep Kaur, Aryan');
  });
});

describe('messaging', () => {
  it('normalises phone numbers with the org default country code', () => {
    expect(normalizePhone('604 555 0101')).toBe('16045550101');
    expect(normalizePhone('+44 7700 900123')).toBe('447700900123');
    expect(normalizePhone('555')).toBe(null);
    expect(waLink('16045550101', 'Hi & bye\nline 2')).toBe('https://wa.me/16045550101?text=Hi%20%26%20bye%0Aline%202');
  });
  it('org settings override defaults one level deep', () => {
    const s = orgSettings({ settings: { messaging: { channel: 'walink' }, scheduleMessage: { footer: 'Thanks' } } });
    expect(s.scheduleMessage.footer).toBe('Thanks');
    expect(s.scheduleMessage.header).toContain('{org}');
    expect(s.mfaRequiredRoles).toEqual(['org_owner', 'org_admin', 'account_manager', 'payroll']);
  });
});
