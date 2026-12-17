// Phase 3 payroll: hours per guard per cycle and WhatsApp hours messages (handover format).
// Module 'hours' (default, Trans World): hours only. Module 'full': adds overtime and pay estimates.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const { loggedIn } = require('../helpers/http');
const { TW, NS } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const m = require('../../src/models');
const payroll = require('../../src/services/payroll');

let orgId; let admin; let officer; let nsAdmin; let savedSettings;
const STARTED = new Date();

beforeAll(async () => {
  orgId = (await orgIds()).transworld;
  savedSettings = (await owner('organizations').where({ id: orgId }).first()).settings;
  admin = await loggedIn(TW, 'admin@transworld.test');
  officer = await loggedIn(TW, 'officer@transworld.test');
  nsAdmin = await loggedIn(NS, 'admin@northshore.test');
});

afterAll(async () => {
  await owner('message_logs').where({ org_id: orgId }).whereIn('kind', ['pay_summary', 'hours_summary', 'hours']).where('created_at', '>=', STARTED).del();
  await owner('organizations').where({ id: orgId }).update({ settings: JSON.stringify(savedSettings) });
  await owner.destroy();
});

describe('payroll report', () => {
  it('Gurpreet 1-15 Nov: 109.08 h, and the guard message matches the handover format', async () => {
    const org = await m.organizations.findBySlug('transworld');
    const r = await payroll.cycleReport({ org, date: '2026-11-05' });
    expect(r.cycle).toEqual({ start: '2026-11-01', end: '2026-11-15' });
    const g = r.guards.find((x) => x.name === 'Gurpreet');
    expect(Math.round(g.hours * 100) / 100).toBe(109.08);
    expect(g.regular + g.ot15 + g.ot2).toBeCloseTo(g.hours);
    const text = payroll.guardMessage(org, r, g).split('\n');
    expect(text[0]).toBe('Pay cycle 1 Nov to 15 Nov 2026 - Gurpreet');
    expect(text[1]).toBe('');
    expect(text[2]).toBe('Wed 04 Nov | Main Site | 18:00 - 07:45 | 13.75 h');
    expect(text[3]).toBe('Thu 05 Nov | Main Site | 18:00 - 07:00 | 13 h');
    expect(text.at(-3)).toBe('Total hours: 109.08 (109 h 05 min)');
    expect(text.at(-1)).toBe('Please reply if anything is wrong. - Trans World Security');
  });

  it('16-30 Nov: 59.42 h for Gurpreet', async () => {
    const org = await m.organizations.findBySlug('transworld');
    const r = await payroll.cycleReport({ org, date: '2026-11-20' });
    expect(Math.round(r.guards.find((x) => x.name === 'Gurpreet').hours * 100) / 100).toBe(59.42);
  });

  it('hours module (default): the owner summary has hours only, no pay or overtime', async () => {
    const org = await m.organizations.findBySlug('transworld');
    const r = await payroll.cycleReport({ org, date: '2026-11-05' });
    const text = payroll.ownerMessage(org, r);
    expect(payroll.isFull(org)).toBe(false);
    expect(text).toMatch(/^Trans World Security - hours for pay cycle 1 Nov to 15 Nov 2026/);
    expect(text).toMatch(/Gurpreet: 109\.08 h \(10 shifts\)/);
    expect(text).not.toMatch(/\$|OT |x1\.5|Estimate/);
    expect(text).toMatch(/Total hours: 1004\.23/);
  });

  it('full module: owner summary lists each guard with hours, overtime, and flags missing approvals and rates', async () => {
    const org = await m.organizations.findBySlug('transworld');
    const r = await payroll.cycleReport({ org, date: '2026-11-05' });
    const text = payroll.ownerMessage(org, r, { full: true });
    expect(text).toMatch(/^Trans World Security - hours for pay cycle 1 Nov to 15 Nov 2026/);
    expect(text).toMatch(/Gurpreet: 109\.08 h \| OT .*x1\.5/);
    expect(text).toMatch(/Not yet approved: \d+ shifts/);
    expect(text).toMatch(/Estimate only: before deductions/);
  });

  it('pay estimate uses the frozen shift rate with overtime multipliers', async () => {
    const org = await m.organizations.findBySlug('transworld');
    const g = await owner('guards').where({ org_id: orgId, name: 'Gurpreet' }).first();
    const shifts = await owner('shifts').where({ org_id: orgId, guard_id: g.id }).whereBetween('date', ['2026-11-01', '2026-11-15']);
    await owner('shifts').whereIn('id', shifts.map((s) => s.id)).update({ pay_rate_snapshot: 20 });
    try {
      const r = await payroll.cycleReport({ org, date: '2026-11-05' });
      const x = r.guards.find((y) => y.name === 'Gurpreet');
      expect(x.missingRate).toBe(0);
      expect(x.pay).toBeCloseTo(20 * (x.regular + 1.5 * x.ot15 + 2 * x.ot2), 6);
    } finally {
      await owner('shifts').whereIn('id', shifts.map((s) => s.id)).update({ pay_rate_snapshot: null });
    }
  });
});

describe('payroll page and messages', () => {
  it('admin sees the payroll page (hours only by default); officers do not', async () => {
    const res = await admin.get('/payroll?cycle=2026-11-01');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Pay cycle 1 Nov – 15 Nov 2026');
    expect(res.text).toContain('Gurpreet');
    expect(res.text).toContain('Hours only: no pay amounts.');
    expect(res.text).not.toContain('Est. gross pay');
    expect(res.text).not.toContain('OT 1.5×');
    expect((await officer.get('/payroll')).status).toBe(403);
    expect((await officer.post('/payroll/messages', { cycle: '2026-11-01' })).status).toBe(403);
    expect((await officer.post('/payroll/settings', { owner_phone: '6045550000' })).status).toBe(403);
  });

  it('saves the owner WhatsApp number, refuses a bad one', async () => {
    const bad = await admin.post('/payroll/settings', { owner_phone: '12', owner_name: 'X' });
    expect(bad.status).toBe(302);
    const ok = await admin.post('/payroll/settings', { owner_phone: '604 555 0199', owner_name: 'Raj' });
    expect(ok.status).toBe(302);
    const org = await owner('organizations').where({ id: orgId }).first();
    expect(org.settings.payroll).toEqual({ ownerPhone: '604 555 0199', ownerName: 'Raj' });
    expect(org.settings.importRules).toBeTruthy(); // other settings kept
  });

  it('hours module: prepares guard hours messages + an owner hours summary (no pay) with WhatsApp links', async () => {
    await admin.post('/payroll/settings', { owner_phone: '604 555 0199', owner_name: 'Raj' });
    const res = await admin.post('/payroll/messages', { cycle: '2026-11-01', guards: 'true', owner: 'true' });
    expect(res.status).toBe(302);
    const batch = new URL(res.headers.location, 'http://x').searchParams.get('batch');
    const rows = await owner('message_logs').where({ org_id: orgId, publish_batch: batch });
    const summary = rows.find((r) => r.kind === 'hours_summary');
    expect(summary.to).toBe('16045550199');
    expect(summary.link).toMatch(/^https:\/\/wa\.me\/16045550199\?text=/);
    expect(summary.body).not.toContain('$');
    expect(rows.filter((r) => r.kind === 'pay_summary')).toHaveLength(0);
    const hours = rows.filter((r) => r.kind === 'hours');
    expect(hours.length).toBeGreaterThan(5);
    expect(hours.find((r) => r.body.startsWith('Pay cycle 1 Nov to 15 Nov 2026 - Gurpreet'))).toBeTruthy();
    const page = await admin.get(res.headers.location);
    expect(page.text).toContain('Owner (Raj): hours summary');
  });

  it('nothing ticked: nothing is created', async () => {
    const before = await owner('message_logs').where({ org_id: orgId }).count({ n: '*' }).first();
    const res = await admin.post('/payroll/messages', { cycle: '2026-11-01' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/payroll?cycle=2026-11-01');
    const after = await owner('message_logs').where({ org_id: orgId }).count({ n: '*' }).first();
    expect(Number(after.n)).toBe(Number(before.n));
  });

  it('full module (switched on per company): pay columns and pay summary appear; officers never see the pay summary', async () => {
    await owner('organizations').where({ id: orgId }).update({
      settings: owner.raw(`jsonb_set(settings, '{payroll}', coalesce(settings->'payroll', '{}'::jsonb) || '{"module":"full"}'::jsonb)`) });
    require('../../src/middleware/tenant').clearOrgCache();
    try {
      const pageFull = await admin.get('/payroll?cycle=2026-11-01');
      expect(pageFull.text).toContain('Est. gross pay');
      expect(pageFull.text).toContain('OT 1.5×');
      const res = await admin.post('/payroll/messages', { cycle: '2026-11-01', owner: 'true' });
      const batch = new URL(res.headers.location, 'http://x').searchParams.get('batch');
      const rows = await owner('message_logs').where({ org_id: orgId, publish_batch: batch });
      expect(rows.map((r) => r.kind)).toEqual(['pay_summary']);
      const summary = rows[0];
      expect(summary.body).toMatch(/Estimate only: before deductions/);
      const officerView = await officer.get('/messages');
      expect(officerView.text).not.toContain(summary.id);
      expect((await officer.post(`/messages/${summary.id}/sent`)).status).toBe(404);
      expect((await admin.get('/messages')).text).toContain(summary.id);
    } finally {
      await owner('organizations').where({ id: orgId }).update({
        settings: owner.raw(`jsonb_set(settings, '{payroll}', coalesce(settings->'payroll', '{}'::jsonb) || '{"module":"hours"}'::jsonb)`) });
      require('../../src/middleware/tenant').clearOrgCache();
    }
  });

  it('another company sees none of it', async () => {
    const page = await nsAdmin.get('/payroll?cycle=2026-11-01');
    expect(page.status).toBe(200);
    expect(page.text).not.toContain('Gurpreet');
    const tw = await owner('message_logs').where({ org_id: orgId }).whereIn('kind', ['pay_summary', 'hours_summary']).first();
    expect((await nsAdmin.post(`/messages/${tw.id}/sent`)).status).toBe(404);
    expect((await nsAdmin.get('/messages')).text).not.toContain(tw.id);
  });
});
