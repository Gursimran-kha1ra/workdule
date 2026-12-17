// Phase 1 gate: build, check and publish a week; guards see only published shifts; one message per guard.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const bcrypt = require('bcryptjs');
const { loggedIn } = require('../helpers/http');
const { TW, TEST_PASSWORD } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const { todayIn, addDays, weekStart } = require('../../src/utils/time');

let orgId; let main; let siteB; let pos; let tester; let charan;
let officer; let admin; let guardC; let supervisor; let accounts;
const STARTED = new Date();
const D = addDays(todayIn('America/Vancouver'), 5); // inside the guard's 4-week view
const WEEK = weekStart(D, 1);

const shiftForm = (o = {}) => ({ date: D, start_time: '06:00', end_time: '18:00', break_min: '0', site_id: main.id, position_id: pos.D1, guard_id: tester.id, ...o });
const shiftsOf = (guardId) => owner('shifts').where({ org_id: orgId, guard_id: guardId }).orderBy('start_time');

beforeAll(async () => {
  orgId = (await orgIds()).transworld;
  main = await owner('sites').where({ org_id: orgId, name: 'Main Site' }).first();
  await owner('sites').where({ id: main.id }).update({ pay_rate: 22, bill_rate: 34 });
  const client = await owner('clients').where({ org_id: orgId }).first();
  [siteB] = await owner('sites').insert({ org_id: orgId, client_id: client.id, name: 'P1 Site B', active: true }).returning('*');
  pos = Object.fromEntries((await owner('positions').where({ org_id: orgId })).map((p) => [p.code, p.id]));
  [tester] = await owner('guards').insert({ org_id: orgId, name: 'P1 Tester', phone: '604 555 0101', status: 'active' }).returning('*');
  charan = await owner('guards').where({ org_id: orgId, name: 'Charan' }).first();
  await owner('users').insert({ org_id: orgId, email: 'p1guard@transworld.test', name: 'P1 Tester', role: 'guard', guard_id: tester.id, password_hash: await bcrypt.hash(TEST_PASSWORD, 4) });

  officer = await loggedIn(TW, 'officer@transworld.test');
  admin = await loggedIn(TW, 'admin@transworld.test');
  accounts = await loggedIn(TW, 'accounts@transworld.test');
  guardC = await loggedIn(TW, 'p1guard@transworld.test');
  // Admin makes Gursimran's login supervise Main Site only (through the Users form).
  const sup = await owner('users').where({ email: 'supervisor@transworld.test' }).first();
  const res = await admin.post(`/users/${sup.id}`, { name: sup.name, email: sup.email, role: 'supervisor', guard_id: sup.guard_id, site_ids: [main.id], active: 'true' });
  expect(res.status).toBe(302);
  supervisor = await loggedIn(TW, 'supervisor@transworld.test');
});

afterAll(async () => {
  // Everything this file created through the app (imported shifts have a source; UI ones don't).
  const created = owner('shifts').where({ org_id: orgId }).where('created_at', '>=', STARTED).where((q) => q.whereNull('source').orWhere('source', 'like', 'copy:%'));
  const ids = await created.clone().pluck('id');
  await owner('shift_events').where({ org_id: orgId }).whereIn('shift_id', ids).del();
  await created.clone().del();
  await owner('message_logs').where({ org_id: orgId }).where('created_at', '>=', STARTED).del();
  await owner('shifts').where({ org_id: orgId, site_id: siteB.id }).del();
  await owner('sites').where({ id: siteB.id }).del();
  await owner('users').where({ email: 'p1guard@transworld.test' }).del();
  await owner('guards').where({ id: tester.id }).del();
  await owner.destroy();
});

describe('shift editor', () => {
  it('officer adds a draft; the guard cannot see it until it is published', async () => {
    const res = await officer.post('/shifts', shiftForm());
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`/schedule?week=${D}`);
    const [s] = await shiftsOf(tester.id);
    expect(s.status).toBe('draft');
    expect((await owner('shift_events').where({ shift_id: s.id, action: 'created' })).length).toBe(1);
    const me = await guardC.get('/me');
    expect(me.text).not.toContain('06:00–18:00');
  });

  it('a double booking is stopped until confirmed, and the override is kept in history', async () => {
    const res = await officer.post('/shifts', shiftForm({ start_time: '10:00', end_time: '14:00', position_id: pos.D2 }));
    expect(res.status).toBe(409);
    expect(res.text).toContain('P1 Tester is booked twice');
    expect(res.text).toContain('Save anyway');
    expect(await shiftsOf(tester.id)).toHaveLength(1);
    const ok = await officer.post('/shifts', shiftForm({ start_time: '10:00', end_time: '14:00', position_id: pos.D2, confirm: '1' }));
    expect(ok.status).toBe(302);
    const second = (await shiftsOf(tester.id)).find((s) => s.start_time.startsWith('10:00'));
    const ev = await owner('shift_events').where({ shift_id: second.id }).first();
    expect(ev.after._overridden[0]).toContain('booked twice');
    // tidy: remove it again (draft -> deleted)
    expect((await officer.post(`/shifts/${second.id}/remove`)).status).toBe(302);
    expect(await owner('shifts').where({ id: second.id }).first()).toBeUndefined();
  });

  it('validation errors re-render the editor; end equal to start is refused', async () => {
    const res = await officer.post('/shifts', shiftForm({ end_time: '06:00' }));
    expect(res.status).toBe(422);
    expect(res.text).toContain('Start and end are the same');
    const bad = await officer.post('/shifts', shiftForm({ site_id: 'not-a-uuid' }));
    expect(bad.status).toBe(422);
  });

  it('officers cannot set a rate override or see the rate box; admins can', async () => {
    const [s] = await shiftsOf(tester.id);
    const form = await officer.get(`/shifts/${s.id}/edit`);
    expect(form.status).toBe(200);
    expect(form.text).not.toContain('rate_override');
    expect(form.text).not.toContain('data-rate-data');
    await officer.post(`/shifts/${s.id}`, shiftForm({ rate_override: '99' }));
    expect((await owner('shifts').where({ id: s.id }).first()).rate_override).toBe(null);
    const adminForm = await admin.get(`/shifts/${s.id}/edit`);
    expect(adminForm.text).toContain('data-rate-data');
  });

  it('notes, tasks and history', async () => {
    const [s] = await shiftsOf(tester.id);
    expect((await officer.post(`/shifts/${s.id}/notes`, { body: 'Bring the gate key' })).status).toBe(302);
    expect((await officer.post(`/shifts/${s.id}/tasks`, { text: 'Lock gate 3 at 23:00' })).status).toBe(302);
    const task = await owner('shift_tasks').where({ shift_id: s.id }).first();
    await officer.post(`/shifts/${s.id}/tasks/${task.id}/toggle`);
    expect((await owner('shift_tasks').where({ id: task.id }).first()).done).toBe(true);
    const page = await officer.get(`/shifts/${s.id}/edit`);
    expect(page.text).toContain('Bring the gate key');
    expect(page.text).toContain('Lock gate 3');
    expect(page.text).toMatch(/Created<\/strong> by Sam/i);
  });

  it('the editor also loads as a fragment for the grid modal', async () => {
    const [s] = await shiftsOf(tester.id);
    const res = await officer.agent.get(`/shifts/${s.id}/edit`).set('Host', TW).set('X-Requested-With', 'fetch');
    expect(res.status).toBe(200);
    expect(res.text).toContain('data-editor-form');
    expect(res.text).not.toContain('<html');
  });
});

describe('publishing', () => {
  it('publishes drafts, freezes rates (higher of site and guard), and sends one message per guard', async () => {
    await admin.post(`/guards/${tester.id}/rates`, { rate: '24', effective_from: '2026-01-01' });
    // 06:00-18:00 then 18:30-23:00 is one 17 h stretch: the editor asks, the officer confirms.
    const asked = await officer.post('/shifts', shiftForm({ start_time: '18:30', end_time: '23:00', position_id: pos.EVE }));
    expect(asked.status).toBe(409);
    expect(asked.text).toContain('works 17 h 00 min straight');
    await officer.post('/shifts', shiftForm({ start_time: '18:30', end_time: '23:00', position_id: pos.EVE, confirm: '1' }));
    const preview = await officer.get(`/schedule/publish?week=${D}`);
    expect(preview.text).toMatch(/Guards who will get one message<\/dt><dd[^>]*>\s*\d+/);
    const res = await officer.post('/schedule/publish', { week: D });
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^\/messages\?batch=/);
    const mine = await shiftsOf(tester.id);
    expect(mine.every((s) => s.status === 'published')).toBe(true);
    expect(mine.map((s) => s.pay_rate_snapshot)).toEqual([24, 24]);
    expect(mine.map((s) => s.bill_rate_snapshot)).toEqual([34, 34]);
    const msgs = await owner('message_logs').where({ org_id: orgId, guard_id: tester.id });
    expect(msgs).toHaveLength(1);
    expect(msgs[0].body).toContain('Trans World Security - schedule update for P1 Tester');
    expect(msgs[0].body.match(/Main Site/g)).toHaveLength(2);
    expect(msgs[0].link).toMatch(/^https:\/\/wa\.me\/16045550101\?text=/);
    // guard now sees them
    expect((await guardC.get('/me')).text).toContain('06:00–18:00');
    // nothing left to publish
    const again = await officer.post('/schedule/publish', { week: D });
    expect(again.headers.location).toBe(`/schedule?week=${WEEK}`);
  });

  it('a rate override wins and is frozen', async () => {
    const s = (await shiftsOf(tester.id)).find((x) => x.start_time.startsWith('18:30'));
    await admin.post(`/shifts/${s.id}`, shiftForm({ start_time: '18:30', end_time: '23:00', position_id: pos.EVE, rate_override: '30', confirm: '1' }));
    await admin.post('/schedule/publish', { week: D });
    expect((await owner('shifts').where({ id: s.id }).first()).pay_rate_snapshot).toBe(30);
  });

  it('changing a published shift keeps it visible, and tells both the old and the new guard', async () => {
    const s = (await shiftsOf(tester.id)).find((x) => x.start_time.startsWith('18:30'));
    const res = await officer.post(`/shifts/${s.id}`, shiftForm({ start_time: '18:30', end_time: '23:00', position_id: pos.EVE, guard_id: charan.id, confirm: '1' }));
    expect(res.status).toBe(302);
    expect((await owner('shifts').where({ id: s.id }).first()).status).toBe('published');
    const page = await officer.get(`/schedule?week=${D}`);
    expect(page.text).toMatch(/Publish schedule changes <span class="count">[1-9]/);
    await officer.post('/schedule/publish', { week: D });
    const tMsg = await owner('message_logs').where({ org_id: orgId, guard_id: tester.id }).orderBy('created_at', 'desc').first();
    expect(tMsg.body).toContain('No longer on your schedule');
    const cMsg = await owner('message_logs').where({ org_id: orgId, guard_id: charan.id }).orderBy('created_at', 'desc').first();
    expect(cMsg.body).toContain('Your new or changed shifts');
    expect(cMsg.status).toBe('no_phone'); // Charan has no phone in the seed
    // give it back so cleanup finds it
    await owner('shifts').where({ id: s.id }).update({ guard_id: tester.id });
  });

  it('removing: a draft is deleted, a published shift is cancelled and announced', async () => {
    const [pub] = await shiftsOf(tester.id);
    await officer.post(`/shifts/${pub.id}/remove`);
    expect((await owner('shifts').where({ id: pub.id }).first()).status).toBe('cancelled');
    const ev = await owner('shift_events').where({ shift_id: pub.id, action: 'cancelled' }).first();
    expect(ev.announce).toBe(true);
    // cancelled shifts can't be edited
    expect((await officer.post(`/shifts/${pub.id}`, shiftForm())).status).toBe(409);
  });

  it('marking a message sent', async () => {
    const msg = await owner('message_logs').where({ org_id: orgId, guard_id: tester.id, status: 'ready' }).first();
    expect((await officer.post(`/messages/${msg.id}/sent`)).status).toBe(302);
    expect((await owner('message_logs').where({ id: msg.id }).first()).status).toBe('sent');
  });
});

describe('supervisors: own sites only', () => {
  it('can add at their site, not at another', async () => {
    const ok = await supervisor.post('/shifts', shiftForm({ guard_id: '', date: addDays(D, 1) }));
    expect(ok.status).toBe(302);
    const no = await supervisor.post('/shifts', shiftForm({ guard_id: '', date: addDays(D, 1), site_id: siteB.id }));
    expect(no.status).toBe(403);
  });
  it('cannot edit or remove a shift at another site, and does not publish it', async () => {
    await admin.post('/shifts', shiftForm({ guard_id: '', site_id: siteB.id, date: addDays(D, 1) }));
    const other = await owner('shifts').where({ org_id: orgId, site_id: siteB.id }).first();
    expect((await supervisor.post(`/shifts/${other.id}`, shiftForm({ guard_id: '', site_id: siteB.id }))).status).toBe(403);
    expect((await supervisor.post(`/shifts/${other.id}/remove`)).status).toBe(403);
    await supervisor.post('/schedule/publish', { week: addDays(D, 1) });
    expect((await owner('shifts').where({ id: other.id }).first()).status).toBe('draft');
    await admin.post(`/shifts/${other.id}/remove`);
  });
});

describe('copy week', () => {
  it('copies a week as drafts with the same guards, and does not duplicate on a second copy', async () => {
    const to = addDays(WEEK, 70);
    const first = await officer.post('/schedule/copy-week', { from: WEEK, to });
    expect(first.status).toBe(302);
    const copied = await owner('shifts').where({ org_id: orgId }).whereBetween('date', [to, addDays(to, 6)]);
    expect(copied.length).toBeGreaterThan(0);
    expect(copied.every((s) => s.status === 'draft')).toBe(true);
    await officer.post('/schedule/copy-week', { from: WEEK, to });
    expect(await owner('shifts').where({ org_id: orgId }).whereBetween('date', [to, addDays(to, 6)])).toHaveLength(copied.length);
    await owner('shifts').where({ org_id: orgId }).whereBetween('date', [to, addDays(to, 6)]).del();
  });
});

describe('coverage and the manager summary (real rosters)', () => {
  afterAll(() => owner('requirements').where({ org_id: orgId }).whereBetween('date', ['2026-12-01', '2026-12-15']).del());

  it('finds Dec 10, 17:00-18:00 short one guard (Charan arrived 18:00)', async () => {
    // Example requirements from the Python app README: 24/7 x1, 2nd coverage 17:00-06:00 x1, overnight 23:00-07:00 x1
    for (const [start_time, end_time] of [['06:00', '06:00'], ['17:00', '06:00'], ['23:00', '07:00']]) {
      const r = await accounts.post('/requirements', { site_id: main.id, date_from: '2026-12-01', date_to: '2026-12-15', start_time, end_time, guards_needed: '1' });
      expect(r.status).toBe(302);
    }
    expect(await owner('requirements').where({ org_id: orgId }).whereBetween('date', ['2026-12-01', '2026-12-15'])).toHaveLength(45);
    const page = await officer.get(`/coverage?site=${main.id}&from=2026-12-10&to=2026-12-10`);
    expect(page.status).toBe(200);
    expect(page.text).toMatch(/<tr class="seg-gap">\s*<td>Thu 10 Dec 17:00<\/td>\s*<td>18:00<\/td>\s*<td class="text-end">2<\/td>\s*<td class="text-end">1 <span class="badge text-bg-danger">short 1<\/span>/);
    // the same gap shows in the schedule checks for that week
    const week = await officer.get('/schedule?week=2026-12-10');
    expect(week.text).toContain('Main Site: short 1 guard Thu 10 Dec 17:00–18:00');
  });

  it('requirements: weekdays filter, validation, and supervisors can only view', async () => {
    const r = await accounts.post('/requirements', { site_id: main.id, date_from: '2026-12-01', date_to: '2026-12-07', weekdays: ['3', '4'], start_time: '14:00', end_time: '22:00', guards_needed: '2', label: 'Show nights' });
    expect(r.status).toBe(302);
    expect(await owner('requirements').where({ org_id: orgId, label: 'Show nights' })).toHaveLength(2); // Wed 2 + Thu 3 Dec
    const bad = await accounts.post('/requirements', { site_id: main.id, date_from: '2026-12-07', date_to: '2026-12-01', start_time: '14:00', end_time: '22:00' });
    expect(bad.status).toBe(422);
    expect(bad.text).toContain('End date is before the start date');
    expect((await supervisor.get('/requirements')).status).toBe(200);
    // schedulers read requirements but only the account manager, admin or owner change them
    expect((await officer.get('/requirements')).status).toBe(200);
    expect((await officer.post('/requirements', { site_id: main.id, date_from: '2026-12-01', date_to: '2026-12-01', start_time: '14:00', end_time: '22:00' })).status).toBe(403);
    expect((await supervisor.post('/requirements', { site_id: main.id, date_from: '2026-12-01', date_to: '2026-12-01', start_time: '14:00', end_time: '22:00' })).status).toBe(403);
  });

  it('manager summary for Dec 9 matches the handover', async () => {
    const page = await officer.get('/schedule/summary?from=2026-12-09&to=2026-12-09');
    expect(page.text).toContain('Wed Dec 9\n24/7 coverage - Gursimran, Samrid Siyal\n2nd additional coverage - 17:00 to 07:00 - Jivenjot\nOverlight'.replace('Overlight', 'Overnight - Manpreet'));
  });
});

describe('guard pay rates', () => {
  it('officers cannot see them; admins add history; one rate per start date', async () => {
    expect((await officer.get(`/guards/${tester.id}/rates`)).status).toBe(403);
    const page = await admin.get(`/guards/${tester.id}/rates`);
    expect(page.text).toContain('$24.00');
    const dup = await admin.post(`/guards/${tester.id}/rates`, { rate: '25', effective_from: '2026-01-01' });
    expect(dup.status).toBe(422);
    expect(dup.text).toContain('already a rate from this date');
  });
});
