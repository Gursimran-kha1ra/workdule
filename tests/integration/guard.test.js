// Phase 2 gate: guards confirm shifts, request open shifts, set availability and clock in/out at the site;
// the office approves times and requests.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const bcrypt = require('bcryptjs');
const { loggedIn, Client } = require('../helpers/http');
const { TW, TEST_PASSWORD } = require('../helpers/constants');
const { owner, orgIds, sampleIds } = require('../helpers/db');
const { epochToLocal, addDays, localToEpoch } = require('../../src/utils/time');
const { payHours } = require('../../src/services/hours');

const TZ = 'America/Vancouver';
const SITE = { lat: 49.2827, lng: -123.1207 };
const near = (m, accuracy = 8) => ({ lat: SITE.lat, lng: SITE.lng + m / (111195 * Math.cos((SITE.lat * Math.PI) / 180)), accuracy });
const STARTED = new Date();

let orgId; let ns; let site; let siteB; let pos; let g1; let g2; let officer; let guard1; let guard2; let supervisor;

/** A shift for a guard that started `minsAgo` minutes ago (local times), lasting `hours`. */
async function shiftNow({ guardId, minsAgo = 10, hours = 4, siteId = site.id, status = 'published' }) {
  const start = Date.now() - minsAgo * 60000;
  const s = epochToLocal(start, TZ); const e = epochToLocal(start + hours * 3600000, TZ);
  const [row] = await owner('shifts').insert({ org_id: orgId, site_id: siteId, position_id: pos.D1, guard_id: guardId, date: s.date,
    start_time: s.time, end_time: e.time, status, published_at: status === 'published' ? new Date() : null }).returning('*');
  return row;
}
const entryOf = (shiftId) => owner('time_entries').where({ shift_id: shiftId }).first();

beforeAll(async () => {
  orgId = (await orgIds()).transworld;
  ns = await sampleIds((await orgIds()).northshore);
  site = await owner('sites').where({ org_id: orgId, name: 'Main Site' }).first();
  await owner('sites').where({ id: site.id }).update({ latitude: SITE.lat, longitude: SITE.lng, geofence_radius_m: 50 });
  const client = await owner('clients').where({ org_id: orgId }).first();
  [siteB] = await owner('sites').insert({ org_id: orgId, client_id: client.id, name: 'P2 Site B' }).returning('*'); // no location set
  pos = Object.fromEntries((await owner('positions').where({ org_id: orgId })).map((p) => [p.code, p.id]));
  [g1] = await owner('guards').insert({ org_id: orgId, name: 'P2 Guard One', phone: '604 555 0111' }).returning('*');
  [g2] = await owner('guards').insert({ org_id: orgId, name: 'P2 Guard Two' }).returning('*');
  for (const [email, g] of [['p2one@transworld.test', g1], ['p2two@transworld.test', g2]]) {
    await owner('users').insert({ org_id: orgId, email, name: g.name, role: 'guard', guard_id: g.id, password_hash: await bcrypt.hash(TEST_PASSWORD, 4) });
  }
  officer = await loggedIn(TW, 'officer@transworld.test');
  guard1 = await loggedIn(TW, 'p2one@transworld.test');
  guard2 = await loggedIn(TW, 'p2two@transworld.test');
  const sup = await owner('users').where({ email: 'supervisor@transworld.test' }).first();
  await owner('site_supervisors').where({ user_id: sup.id }).del();
  await owner('site_supervisors').insert({ org_id: orgId, site_id: siteB.id, user_id: sup.id }); // supervises Site B only
  supervisor = await loggedIn(TW, 'supervisor@transworld.test');
});

afterAll(async () => {
  const ids = await owner('shifts').where({ org_id: orgId }).where((q) => q.whereIn('guard_id', [g1.id, g2.id]).orWhere('site_id', siteB.id)
    .orWhere('created_at', '>=', STARTED).whereNull('source')).pluck('id');
  await owner('shift_events').whereIn('shift_id', ids).del();
  await owner('shifts').whereIn('id', ids).del();
  await owner('users').whereIn('email', ['p2one@transworld.test', 'p2two@transworld.test']).del();
  await owner('guards').whereIn('id', [g1.id, g2.id]).del();
  await owner('site_supervisors').where({ site_id: siteB.id }).del();
  await owner('sites').where({ id: siteB.id }).del();
  await owner('sites').where({ id: site.id }).update({ latitude: null, longitude: null });
  await owner.destroy();
});

describe('clock in and out at the site', () => {
  it('inside the radius: clock in, clock out, office approves, pay uses the clocked times', async () => {
    const s = await shiftNow({ guardId: g1.id });
    const home = await guard1.get('/me');
    expect(home.text).toContain('Clock in');
    const res = await guard1.post('/me/clock', { action: 'in', ...near(20) });
    expect(res.status).toBe(302);
    let e = await entryOf(s.id);
    expect([e.status, e.in_distance_m, e.flags]).toEqual(['open', 20, ['late']]); // started 10 min ago -> late
    expect((await guard1.post('/me/clock', { action: 'in', ...near(5) })).status).toBe(409); // already in
    await guard1.post('/me/clock', { action: 'out', ...near(5) });
    e = await entryOf(s.id);
    expect(e.status).toBe('submitted');
    expect(e.flags).toContain('early_leave');
    const page = await officer.get('/timeclock');
    expect(page.text).toContain('P2 Guard One');
    expect(page.text).toContain('Left early');
    await officer.post(`/timeclock/${s.id}/approve`, { mode: 'actual' });
    e = await entryOf(s.id);
    expect(e.status).toBe('approved');
    const row = { ...(await owner('shifts').where({ id: s.id }).first()), ...e };
    expect(payHours(row, TZ)).toBeLessThan(0.1); // clocked in and out within seconds
  });

  it('outside the radius: refused with the distance; with a reason it goes to the office as pending', async () => {
    const s = await shiftNow({ guardId: g2.id, minsAgo: -10 }); // starts in 10 min
    const res = await guard2.post('/me/clock', { action: 'in', ...near(300) });
    expect(res.status).toBe(422);
    expect(res.text).toMatch(/You are about 300 m from Main Site/);
    expect(res.text).toContain('Send clock-in for approval');
    expect(await entryOf(s.id)).toBeUndefined();
    await guard2.post('/me/clock', { action: 'in', ...near(300), reason: 'Gate 3 entrance, pin is at the office' });
    const e = await entryOf(s.id);
    expect(e.status).toBe('pending');
    expect(e.flags).toEqual(expect.arrayContaining(['outside_radius', 'exception']));
    expect(e.flags).not.toContain('late');
    const page = await officer.get('/timeclock');
    expect(page.text).toContain('Gate 3 entrance');
    expect(page.text).toContain('Needs approval');
    // the office corrects and approves
    await officer.post(`/timeclock/${s.id}/correct`, { clock_in: s.start_time.slice(0, 5), clock_out: s.end_time.slice(0, 5), reason: 'Confirmed on site by supervisor' });
    const after = await entryOf(s.id);
    expect([after.status, after.adjusted_reason]).toEqual(['approved', 'Confirmed on site by supervisor']);
    expect(after.recorded_in_at).toEqual(e.recorded_in_at); // what the phone sent is never changed
  });

  it('refuses vague locations and missing locations; a site without a location is allowed but flagged', async () => {
    await owner('shifts').where({ guard_id: g1.id }).del();
    const s = await shiftNow({ guardId: g1.id, minsAgo: 0 });
    expect((await guard1.post('/me/clock', { action: 'in', ...near(5, 800) })).text).toContain('could not get a precise location');
    expect((await guard1.post('/me/clock', { action: 'in' })).text).toContain('could not read your location');
    await owner('shifts').where({ id: s.id }).update({ site_id: siteB.id });
    expect((await guard1.post('/me/clock', { action: 'in' })).status).toBe(302);
    expect((await entryOf(s.id)).flags).toContain('no_site_location');
  });

  it('no shift in the window: clock-in is refused; no-show pays 0 h', async () => {
    await owner('shifts').where({ guard_id: g2.id }).del();
    const later = await shiftNow({ guardId: g2.id, minsAgo: -120 }); // starts in 2 h
    expect((await guard2.post('/me/clock', { action: 'in', ...near(5) })).status).toBe(409);
    const past = await shiftNow({ guardId: g2.id, minsAgo: 600, hours: 8 }); // ended 2 h ago, never clocked
    expect((await officer.get('/timeclock')).text).toContain('No clock-in');
    await officer.post(`/timeclock/${past.id}/no-show`);
    const row = { ...(await owner('shifts').where({ id: past.id }).first()), ...(await entryOf(past.id)) };
    expect(payHours(row, TZ)).toBe(0);
    await owner('shifts').where({ id: later.id }).del();
  });

  it('time corrections land on the right day for overnight shifts', async () => {
    const [night] = await owner('shifts').insert({ org_id: orgId, site_id: site.id, position_id: pos.N1, guard_id: g2.id, date: '2026-12-01',
      start_time: '23:00', end_time: '07:00', status: 'published' }).returning('*');
    await officer.post(`/timeclock/${night.id}/correct`, { clock_in: '00:30', clock_out: '07:10', reason: 'Late, bus' });
    const e = await entryOf(night.id);
    expect(new Date(e.clock_in).getTime()).toBe(localToEpoch('2026-12-02', '00:30', TZ));
    expect(new Date(e.clock_out).getTime()).toBe(localToEpoch('2026-12-02', '07:10', TZ));
  });

  it('supervisors approve times at their own sites only', async () => {
    const own = await shiftNow({ guardId: g2.id, minsAgo: 600, hours: 8, siteId: siteB.id });
    const other = await shiftNow({ guardId: g2.id, minsAgo: 600, hours: 8 });
    expect((await supervisor.post(`/timeclock/${own.id}/no-show`)).status).toBe(302);
    expect((await supervisor.post(`/timeclock/${other.id}/no-show`)).status).toBe(403);
    expect((await supervisor.get('/timeclock')).text).not.toContain(`/timeclock/${other.id}/`);
  });
});

describe('guards who are not on the app', () => {
  it('show as "Not on the app" (not a problem) and are approved in bulk at scheduled times', async () => {
    const [noLogin] = await owner('guards').insert({ org_id: orgId, name: 'P2 Paper Guard' }).returning('*');
    const past = await shiftNow({ guardId: noLogin.id, minsAgo: 600, hours: 8 });
    const page = await officer.get('/timeclock');
    expect(page.text).toMatch(/P2 Paper Guard[\s\S]*?Not on the app/);
    const today = epochToLocal(Date.now(), TZ).date;
    expect((await officer.post('/timeclock/approve-off-app', { from: addDays(today, -1), to: today })).status).toBe(302);
    const e = await entryOf(past.id);
    expect([e.status, e.clock_in, e.source]).toEqual(['approved', null, 'schedule']);
    await owner('shifts').where({ id: past.id }).del();
    await owner('guards').where({ id: noLogin.id }).del();
  });
});

describe('confirming shifts', () => {
  it('a guard confirms their own published shift; a change resets it; nobody else can confirm it', async () => {
    const s = await shiftNow({ guardId: g1.id, minsAgo: -2880 }); // in two days
    expect((await guard2.post(`/me/shifts/${s.id}/ack`)).status).toBe(404);
    expect((await guard1.post(`/me/shifts/${s.id}/ack`)).status).toBe(302);
    expect((await owner('shifts').where({ id: s.id }).first()).acknowledged_at).toBeTruthy();
    const grid = await officer.get(`/schedule?week=${s.date}`);
    expect(grid.text).toContain('guard acknowledged');
    await officer.post(`/shifts/${s.id}`, { date: s.date, start_time: '09:00', end_time: '17:00', break_min: '0', site_id: s.site_id, position_id: s.position_id, guard_id: g1.id, confirm: '1' });
    expect((await owner('shifts').where({ id: s.id }).first()).acknowledged_at).toBe(null);
  });
});

describe('open shifts', () => {
  it('guards request; the office sees the checks and gives the shift to one; the others are closed', async () => {
    const date = addDays(epochToLocal(Date.now(), TZ).date, 3);
    const [open] = await owner('shifts').insert({ org_id: orgId, site_id: site.id, position_id: pos.D2, date, start_time: '06:00', end_time: '18:00', status: 'published' }).returning('*');
    expect((await guard1.get('/me/open-shifts')).text).toContain('Take shift'); // Phase 3 default; requests still work
    await guard1.post(`/me/open-shifts/${open.id}/request`);
    await guard2.post(`/me/open-shifts/${open.id}/request`);
    expect((await guard1.get('/me/open-shifts')).text).toContain('Requested');
    const page = await officer.get('/requests');
    expect(page.text).toContain('P2 Guard One');
    expect(page.text).toContain('P2 Guard Two');
    const r1 = await owner('open_shift_requests').where({ shift_id: open.id, guard_id: g1.id }).first();
    expect((await officer.post(`/requests/${r1.id}/approve`)).status).toBe(302);
    const s = await owner('shifts').where({ id: open.id }).first();
    expect([s.guard_id, s.status]).toEqual([g1.id, 'published']);
    const statuses = (await owner('open_shift_requests').where({ shift_id: open.id }).orderBy('guard_id')).map((r) => [r.guard_id === g1.id ? 'g1' : 'g2', r.status]).sort();
    expect(statuses).toEqual([['g1', 'approved'], ['g2', 'closed']]);
    // the change waits for the next publish, so the guard is told once
    expect(await owner('shift_events').where({ shift_id: open.id, announce: true }).whereNull('announced_at')).toHaveLength(1);
    expect((await guard2.get('/me/open-shifts')).text).not.toContain(`/me/open-shifts/${open.id}/request`);
  });
});

describe('availability', () => {
  it("a guard marks a day they can't work; booking them then needs confirmation", async () => {
    const date = addDays(epochToLocal(Date.now(), TZ).date, 6);
    expect((await guard2.post('/me/availability', { kind: 'date', date, all_day: '1', reason: 'Exam' })).status).toBe(302);
    expect((await guard2.post('/me/availability', { kind: 'date', date: '2020-01-01', all_day: '1' })).status).toBe(422);
    expect((await guard2.get('/me/availability')).text).toContain('Exam');
    const res = await officer.post('/shifts', { date, start_time: '06:00', end_time: '18:00', break_min: '0', site_id: site.id, position_id: pos.D1, guard_id: g2.id });
    expect(res.status).toBe(409);
    expect(res.text).toContain('P2 Guard Two marked themselves unavailable');
    expect((await officer.get(`/guards/${g2.id}/availability`)).text).toContain('Exam');
    expect((await guard1.get('/me/availability')).text).not.toContain('Exam'); // only their own
  });
});

describe('profile', () => {
  it('password change needs the current password', async () => {
    expect((await guard1.post('/me/password', { current: 'wrong-wrong-wrong', password: 'New-password-2026', confirm: 'New-password-2026' })).status).toBe(422);
    expect((await guard1.post('/me/password', { current: TEST_PASSWORD, password: 'New-password-2026', confirm: 'New-password-2026' })).status).toBe(302);
    expect((await new Client(TW).login('p2one@transworld.test', 'New-password-2026')).status).toBe(302);
    expect((await guard1.get('/me/profile')).status).toBe(200); // this device stays signed in
  });
});

describe('a Trans World guard cannot reach North Shore records from the phone', () => {
  it('confirm, request, withdraw and delete all answer 404 and change nothing', async () => {
    const nsShift = await owner('shifts').where({ id: ns.shifts }).first();
    expect((await guard2.post(`/me/shifts/${ns.shifts}/ack`)).status).toBe(404);
    expect((await guard2.post(`/me/open-shifts/${ns.shifts}/request`)).status).toBe(409);
    expect((await guard2.post(`/me/requests/${ns.open_shift_requests}/withdraw`)).status).toBe(404);
    expect((await guard2.post(`/me/availability/${ns.availability}/delete`)).status).toBe(404);
    expect(await owner('shifts').where({ id: ns.shifts }).first()).toEqual(nsShift);
    expect(await owner('availability').where({ id: ns.availability }).first()).toBeTruthy();
    expect(await owner('open_shift_requests').where({ org_id: orgId, shift_id: ns.shifts })).toHaveLength(0);
    for (const page of ['/me', '/me/open-shifts', '/me/availability', '/me/profile']) {
      expect((await guard2.get(page)).text).not.toContain('NS-Secret');
    }
  });
});
