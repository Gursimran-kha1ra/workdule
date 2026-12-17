// Phase 3: "Take shift" for open shifts, with the agreed safeguards.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const bcrypt = require('bcryptjs');
const { loggedIn } = require('../helpers/http');
const { TW, NS, TEST_PASSWORD } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const { addDays, todayIn, epochToLocal } = require('../../src/utils/time');
const openShifts = require('../../src/services/openShifts');
const m = require('../../src/models');

const TZ = 'America/Vancouver';
let orgId; let site; let siteB; let pos; let ga; let gb; let gc; let gd; let A; let C; let admin; let supB; let nsAdmin;
const made = [];
const day = (n) => addDays(todayIn(TZ), n);

async function openShift(date, start = '18:00', end = '23:00', siteId = site.id) {
  const [s] = await owner('shifts').insert({ org_id: orgId, site_id: siteId, position_id: pos, date, start_time: start, end_time: end,
    status: 'published', published_at: new Date() }).returning('*');
  made.push(s.id);
  return s;
}
const userOf = (email) => owner('users').where({ email }).first().then((u) => ({ ...u }));

beforeAll(async () => {
  orgId = (await orgIds()).transworld;
  site = await owner('sites').where({ org_id: orgId, name: 'Main Site' }).first();
  const client = await owner('clients').where({ org_id: orgId }).first();
  [siteB] = await owner('sites').insert({ org_id: orgId, client_id: client.id, name: 'TS Site B' }).returning('*');
  pos = (await owner('positions').where({ org_id: orgId, code: 'D1' }).first()).id;
  [ga] = await owner('guards').insert({ org_id: orgId, name: 'TS Alpha', phone: '604 555 0181' }).returning('*');
  [gb] = await owner('guards').insert({ org_id: orgId, name: 'TS Bravo' }).returning('*');
  [gc] = await owner('guards').insert({ org_id: orgId, name: 'TS Charlie', licence_expiry: day(-3) }).returning('*');
  [gd] = await owner('guards').insert({ org_id: orgId, name: 'TS Delta' }).returning('*');
  for (const [email, g] of [['ts-a@transworld.test', ga], ['ts-b@transworld.test', gb], ['ts-c@transworld.test', gc], ['ts-d@transworld.test', gd]]) {
    await owner('users').insert({ org_id: orgId, email, name: g.name, role: 'guard', guard_id: g.id, password_hash: await bcrypt.hash(TEST_PASSWORD, 4) });
  }
  A = await loggedIn(TW, 'ts-a@transworld.test');
  C = await loggedIn(TW, 'ts-c@transworld.test');
  admin = await loggedIn(TW, 'admin@transworld.test');
  const supId = (await owner('users').where({ email: 'supervisor@transworld.test' }).first()).id;
  await owner('site_supervisors').where({ user_id: supId }).del();
  await owner('site_supervisors').insert({ org_id: orgId, site_id: siteB.id, user_id: supId });
  supB = await loggedIn(TW, 'supervisor@transworld.test');
  nsAdmin = await loggedIn(NS, 'admin@northshore.test');
});

afterAll(async () => {
  await owner('message_logs').whereIn('guard_id', [ga.id, gb.id, gc.id, gd.id]).del();
  await owner('open_shift_requests').whereIn('shift_id', made).del();
  await owner('shift_events').whereIn('shift_id', made).del();
  await owner('shifts').whereIn('id', made).del();
  await owner('users').whereIn('email', ['ts-a@transworld.test', 'ts-b@transworld.test', 'ts-c@transworld.test', 'ts-d@transworld.test']).del();
  await owner('guards').whereIn('id', [ga.id, gb.id, gc.id, gd.id]).del();
  await owner('site_supervisors').where({ site_id: siteB.id }).del();
  await owner('sites').where({ id: siteB.id }).del();
  await owner.destroy();
});

describe('guard: Take shift', () => {
  it('shows "Take shift" and the shift becomes the guard\'s at once; the office sees it as picked up', async () => {
    const s = await openShift(day(2));
    const page = await A.get('/me/open-shifts');
    expect(page.text).toContain('Take shift');
    expect(page.text).not.toContain('I can work this');
    const res = await A.post(`/me/open-shifts/${s.id}/take`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/me');
    const row = await owner('shifts').where({ id: s.id }).first();
    expect(row).toMatchObject({ guard_id: ga.id, pickup_status: 'to_confirm', pickup_warnings: [] });
    expect(row.acknowledged_at).not.toBeNull();
    expect((await A.get('/me')).text).toContain('TS Site B'.slice(0, 0) + 'Main Site');
    const office = await admin.get('/requests');
    expect(office.text).toContain('Picked up, to confirm');
    expect(office.text).toContain('TS Alpha');
    const att = await admin.get('/timeclock/attention.json');
    expect(att.body.pickups.map((p) => p.id)).toContain(s.id);
    expect(att.body.requests).toBeGreaterThanOrEqual(1);
    expect(await owner('shift_events').where({ shift_id: s.id })).toHaveLength(1);
  });

  it('first tap wins: two guards at the same moment, exactly one gets it', async () => {
    const s = await openShift(day(3));
    const org = await m.organizations.findBySlug('transworld');
    const ua = await userOf('ts-a@transworld.test'); const ub = await userOf('ts-b@transworld.test');
    const results = await Promise.allSettled([
      openShifts.take({ org, user: ua, shiftId: s.id }), openShifts.take({ org, user: ub, shiftId: s.id }),
    ]);
    const won = results.filter((r) => r.status === 'fulfilled' && r.value.ok);
    const lost = results.filter((r) => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0].reason.message).toBe('Someone just took this shift.');
    const row = await owner('shifts').where({ id: s.id }).first();
    expect([ga.id, gb.id]).toContain(row.guard_id);
  });

  it('errors block: an expired licence or a double booking, nothing changes and the reason is shown', async () => {
    const s = await openShift(day(4));
    const res = await C.post(`/me/open-shifts/${s.id}/take`);
    expect(res.status).toBe(302);
    expect((await owner('shifts').where({ id: s.id }).first()).guard_id).toBeNull();
    const flash = await C.get('/me/open-shifts');
    expect(flash.text).toMatch(/can.*t take this shift/i);

    const mine = await openShift(day(5), '17:00', '23:30');
    await owner('shifts').where({ id: mine.id }).update({ guard_id: gb.id });
    const clash = await openShift(day(5), '20:00', '23:00', siteB.id);
    const org = await m.organizations.findBySlug('transworld');
    const r = await openShifts.take({ org, user: await userOf('ts-b@transworld.test'), shiftId: clash.id });
    expect(r).toMatchObject({ ok: false, blocked: true });
    expect((await owner('shifts').where({ id: clash.id }).first()).guard_id).toBeNull();
  });

  it('warnings allow it but mark "Needs office check" (long stretch)', async () => {
    const before = await openShift(day(6), '06:00', '18:00');
    await owner('shifts').where({ id: before.id }).update({ guard_id: gd.id });
    const s = await openShift(day(6), '18:00', '23:00', siteB.id);
    const org = await m.organizations.findBySlug('transworld');
    const r = await openShifts.take({ org, user: await userOf('ts-d@transworld.test'), shiftId: s.id });
    expect(r.ok).toBe(true);
    expect(r.warnings.length).toBeGreaterThan(0);
    expect((await owner('shifts').where({ id: s.id }).first()).pickup_warnings.length).toBeGreaterThan(0);
    expect((await admin.get('/requests')).text).toContain('Needs office check');
  });

  it('a shift that has started cannot be taken', async () => {
    const st = epochToLocal(Date.now() - 30 * 60000, TZ);
    const en = epochToLocal(Date.now() + 3 * 3600000, TZ);
    const s = await openShift(st.date, st.time, en.time);
    const org = await m.organizations.findBySlug('transworld');
    await expect(openShifts.take({ org, user: await userOf('ts-a@transworld.test'), shiftId: s.id })).rejects.toThrow(/already started/);
  });
});

describe('office: confirm, edit, unassign', () => {
  it('unassign: shift open again and the guard gets a message with the reason', async () => {
    const s = await openShift(day(7));
    await A.post(`/me/open-shifts/${s.id}/take`);
    const res = await admin.post(`/pickups/${s.id}/unassign`, { reason: 'Client asked for a supervisor' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/messages');
    const row = await owner('shifts').where({ id: s.id }).first();
    expect(row).toMatchObject({ guard_id: null, pickup_status: null });
    const msg = await owner('message_logs').where({ guard_id: ga.id }).orderBy('created_at', 'desc').first();
    expect(msg.body).toContain('no longer yours');
    expect(msg.body).toContain('Client asked for a supervisor');
    expect(msg.link).toMatch(/^https:\/\/wa\.me\/16045550181/);
    expect((await A.get('/me/open-shifts')).text).toContain('Take shift'); // open again
  });

  it('confirm clears it from the list; supervisors only at their own sites; other companies get 404', async () => {
    const s = await openShift(day(8));
    await A.post(`/me/open-shifts/${s.id}/take`);
    expect((await supB.post(`/pickups/${s.id}/confirm`)).status).toBe(403); // Main Site is not theirs
    expect((await nsAdmin.post(`/pickups/${s.id}/confirm`)).status).toBe(404);
    expect((await nsAdmin.post(`/pickups/${s.id}/unassign`)).status).toBe(404);
    expect((await admin.post(`/pickups/${s.id}/confirm`)).status).toBe(302);
    expect((await owner('shifts').where({ id: s.id }).first()).pickup_status).toBe('confirmed');
  });
});

describe('request mode (setting)', () => {
  it('with openShifts.mode = request, Take is refused and the page offers a request instead', async () => {
    // In memory only: other test files run in parallel against the same organization.
    const org = await m.organizations.findBySlug('transworld');
    const reqOrg = { ...org, settings: { ...(org.settings || {}), openShifts: { mode: 'request' } } };
    const s = await openShift(day(9));
    await expect(openShifts.take({ org: reqOrg, user: await userOf('ts-b@transworld.test'), shiftId: s.id })).rejects.toThrow(/approves open shifts/);
    expect(openShifts.mode(reqOrg)).toBe('request');
    const ejs = require('ejs');
    const html = await ejs.renderFile(require('node:path').join(__dirname, '../../src/views/pages/guard/open-shifts.ejs'),
      { list: [{ id: s.id, date: s.date, range: '18:00–23:00', hours: 5, position_name: 'D1', site_name: 'Main Site', request: null, started: false }],
        mode: 'request', csrfToken: 'x', fmt: require('../../src/utils/format') });
    expect(html).toContain('I can work this');
    expect(html).not.toContain('Take shift');
  });
});
