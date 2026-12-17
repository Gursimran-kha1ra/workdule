// Office roles by job (17 Dec 2026): Owner, Admin, Account manager, Scheduler, Payroll.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const { loggedIn } = require('../helpers/http');
const { TW } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const { addDays, todayIn } = require('../../src/utils/time');

let twId; let main; let sched; let acct; let pay; let own; let admin; let sup;
const WEEK = '2027-02-08'; // Monday, nothing seeded there

beforeAll(async () => {
  twId = (await orgIds()).transworld;
  main = await owner('sites').where({ org_id: twId, name: 'Main Site' }).first();
  sched = await loggedIn(TW, 'officer@transworld.test');
  acct = await loggedIn(TW, 'accounts@transworld.test');
  pay = await loggedIn(TW, 'payroll@transworld.test');
  own = await loggedIn(TW, 'owner@transworld.test');
  admin = await loggedIn(TW, 'admin@transworld.test');
  sup = await loggedIn(TW, 'supervisor@transworld.test');
});

afterAll(async () => {
  await owner('hours_queries').where({ org_id: twId }).where('note', 'like', 'RT %').del();
  await owner('shift_events').whereIn('shift_id', owner('shifts').select('id').where({ org_id: twId }).whereBetween('date', [WEEK, addDays(WEEK, 6)])).del();
  await owner('shifts').where({ org_id: twId }).whereBetween('date', [WEEK, addDays(WEEK, 6)]).del();
  await owner('requirements').where({ org_id: twId }).whereBetween('date', [WEEK, addDays(WEEK, 6)]).del();
  await owner('sites').where({ id: main.id }).update({ pay_rate: main.pay_rate, bill_rate: main.bill_rate });
  await owner.destroy();
});

describe('who may open what', () => {
  it.each([
    // scheduler: schedule and people, no money, no clients
    ['sched', 'GET', '/schedule', 200], ['sched', 'GET', '/guards/new', 200], ['sched', 'GET', '/timeclock', 200],
    ['sched', 'GET', '/payroll', 403], ['sched', 'GET', '/clients/new', 403], ['sched', 'GET', '/sites/new', 403], ['sched', 'GET', '/users', 403],
    // account manager: clients, sites, requirements; schedule read-only; no hours or payroll
    ['acct', 'GET', '/clients/new', 200], ['acct', 'GET', '/sites/new', 200], ['acct', 'GET', '/requirements', 200], ['acct', 'GET', '/schedule', 200],
    ['acct', 'GET', '/shifts/new', 403], ['acct', 'GET', '/timeclock', 403], ['acct', 'GET', '/payroll', 403], ['acct', 'GET', '/users', 403],
    // payroll: payroll and time clock (read), schedule read-only; no clients, people edits or shifts
    ['pay', 'GET', '/payroll', 200], ['pay', 'GET', '/timeclock', 200], ['pay', 'GET', '/schedule', 200],
    ['pay', 'GET', '/shifts/new', 403], ['pay', 'GET', '/clients/new', 403], ['pay', 'GET', '/guards/new', 403], ['pay', 'GET', '/users', 403],
    // owner and admin: everything office
    ['own', 'GET', '/payroll', 200], ['own', 'GET', '/clients/new', 200], ['own', 'GET', '/users', 200],
    ['admin', 'GET', '/payroll', 200], ['admin', 'GET', '/sites/new', 200], ['admin', 'GET', '/users/new', 200],
  ])('%s %s %s -> %i', async (who, method, path, status) => {
    const c = { sched, acct, pay, own, admin }[who];
    expect((await c.get(path)).status).toBe(status);
  });

  it('admin can give the new roles; the user list shows their names', async () => {
    const form = await admin.get('/users/new');
    expect(form.text).toContain('value="account_manager"');
    expect(form.text).toContain('value="payroll"');
    expect(form.text).toContain('>Scheduler<');
  });
});

describe('rates', () => {
  it('account manager sets billing and pay rates; payroll sees them but cannot change them; scheduler never sees them', async () => {
    const res = await acct.post(`/sites/${main.id}`, { name: 'Main Site', client_id: main.client_id, address: main.address || '', pay_rate: '23.50', bill_rate: '36.00', active: 'true', geofence_radius_m: '50' });
    expect(res.status).toBe(302);
    const after = await owner('sites').where({ id: main.id }).first();
    expect([after.pay_rate, after.bill_rate]).toEqual([23.5, 36]);
    expect((await pay.get('/sites')).text).toContain('$36.00');
    expect((await pay.post(`/sites/${main.id}`, { name: 'Main Site', client_id: main.client_id, bill_rate: '1' })).status).toBe(403);
    const schedPage = await sched.get('/sites');
    expect(schedPage.status).toBe(200);
    expect(schedPage.text).not.toContain('$36.00');
    expect((await sched.get('/shifts/new')).text).not.toContain('Client bill rate');
  });
});

describe('hours: the scheduler approves, payroll asks to verify', () => {
  let shift;
  beforeAll(async () => {
    const d = addDays(todayIn('America/Vancouver'), -2);
    const g = await owner('guards').where({ org_id: twId, name: 'Diya' }).first();
    const pos = await owner('positions').where({ org_id: twId, code: 'D1' }).first();
    [shift] = await owner('shifts').insert({ org_id: twId, site_id: main.id, position_id: pos.id, guard_id: g.id, date: d, start_time: '06:00', end_time: '14:00', status: 'published', description: 'RT shift' }).returning('*');
  });
  afterAll(async () => {
    await owner('hours_queries').where({ shift_id: shift.id }).del();
    await owner('time_entries').where({ shift_id: shift.id }).del();
    await owner('shifts').where({ id: shift.id }).del();
  });

  it('payroll sees the Time clock read-only and cannot approve', async () => {
    const page = await pay.get(`/timeclock?from=${shift.date}&to=${shift.date}`);
    expect(page.text).toContain('Read-only for payroll');
    expect(page.text).toContain('Ask to verify');
    expect(page.text).not.toContain('Pay scheduled times');
    expect((await pay.post(`/timeclock/${shift.id}/approve`, { mode: 'scheduled' })).status).toBe(403);
    expect((await pay.post(`/timeclock/${shift.id}/no-show`)).status).toBe(403);
  });

  it('payroll asks; the scheduler sees it on the dashboard and answers; payroll sees the answer', async () => {
    expect((await pay.post(`/timeclock/${shift.id}/ask`, { note: '' })).status).toBe(422);
    expect((await pay.post(`/timeclock/${shift.id}/ask`, { note: 'RT clock-out looks late' })).status).toBe(302);
    expect((await pay.post(`/timeclock/${shift.id}/ask`, { note: 'RT again' })).status).toBe(409); // one open question per shift
    expect((await sched.post(`/timeclock/${shift.id}/ask`, { note: 'RT nope' })).status).toBe(403); // asking is payroll's job
    const dash = await sched.get('/dashboard');
    expect(dash.text).toContain('Payroll asks you to verify');
    expect(dash.text).toContain('RT clock-out looks late');
    const q = await owner('hours_queries').where({ shift_id: shift.id }).first();
    expect((await pay.post(`/queries/${q.id}/answer`, { answer: 'self-answer' })).status).toBe(403);
    expect((await sched.post(`/queries/${q.id}/answer`, { answer: 'RT confirmed with supervisor' })).status).toBe(302);
    const payDash = await pay.get('/dashboard');
    expect(payDash.text).toContain('RT confirmed with supervisor');
  });

  it('approving the shift answers an open question automatically', async () => {
    await pay.post(`/timeclock/${shift.id}/ask`, { note: 'RT second question' });
    expect((await sched.post(`/timeclock/${shift.id}/approve`, { mode: 'scheduled' })).status).toBe(302);
    const q = await owner('hours_queries').where({ shift_id: shift.id, note: 'RT second question' }).first();
    expect(q.resolved_at).not.toBeNull();
    expect(q.answer).toBe('Approved at the scheduled times.');
  });
});

describe('one click: draft shifts from client requirements', () => {
  it('creates only the missing open drafts, with the right position, and never duplicates', async () => {
    const n1 = await owner('positions').where({ org_id: twId, code: 'N1' }).first();
    // Mon: 24/7 day x1 (no position: picked from habit), Mon: night x2 with position N1
    await acct.post('/requirements', { site_id: main.id, date_from: WEEK, date_to: WEEK, start_time: '06:00', end_time: '18:00', guards_needed: '1', label: 'RT day' });
    await acct.post('/requirements', { site_id: main.id, date_from: WEEK, date_to: WEEK, start_time: '18:00', end_time: '06:00', guards_needed: '2', position_id: n1.id, label: 'RT night' });
    // one night guard already planned
    const g = await owner('guards').where({ org_id: twId, name: 'Aryan' }).first();
    await owner('shifts').insert({ org_id: twId, site_id: main.id, position_id: n1.id, guard_id: g.id, date: WEEK, start_time: '18:00', end_time: '06:00', status: 'draft' });

    expect((await acct.post('/schedule/generate', { week: WEEK })).status).toBe(403); // scheduler's job
    const res = await sched.post('/schedule/generate', { week: WEEK });
    expect(res.status).toBe(302);
    const shifts = await owner('shifts').where({ 'shifts.org_id': twId, 'shifts.date': WEEK }).join('positions', 'positions.id', 'shifts.position_id').select('shifts.*', 'positions.code');
    const created = shifts.filter((s) => s.guard_id == null);
    expect(created).toHaveLength(2); // 1 day + 1 night (the other night is Aryan's)
    expect(created.every((s) => s.status === 'draft')).toBe(true);
    const day = created.find((s) => String(s.start_time).startsWith('06:00'));
    expect(day.code).toBe('D1'); // Main Site's 06:00 shifts are usually Day 1
    expect(created.find((s) => String(s.start_time).startsWith('18:00')).code).toBe('N1');

    await sched.post('/schedule/generate', { week: WEEK }); // again: nothing new
    expect(await owner('shifts').where({ org_id: twId, date: WEEK })).toHaveLength(3);
  });
});

describe('dashboards by job', () => {
  const has = (t, s) => t.includes(s);
  it('scheduler: schedule; payroll: payroll; account manager: clients; owner: all three', async () => {
    const [s, p, a, o] = await Promise.all([sched, pay, acct, own].map((c) => c.get('/dashboard').then((r) => r.text)));
    expect([has(s, 'id="opsH"'), has(s, 'id="payH"'), has(s, 'id="cliH"')]).toEqual([true, false, false]);
    expect([has(p, 'id="opsH"'), has(p, 'id="payH"'), has(p, 'id="cliH"')]).toEqual([false, true, false]);
    expect([has(a, 'id="opsH"'), has(a, 'id="payH"'), has(a, 'id="cliH"')]).toEqual([false, false, true]);
    expect([has(o, 'id="opsH"'), has(o, 'id="payH"'), has(o, 'id="cliH"')]).toEqual([true, true, true]);
    expect(s).toContain('Drafts from client requirements');
    const supDash = await sup.get('/dashboard');
    expect(supDash.text).toContain('id="opsH"');
    expect(supDash.text).not.toContain('Drafts from client requirements'); // supervisors don't generate
  });
});
