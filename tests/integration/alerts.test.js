// Phase 3: missed clock-in alerts (15 min after start), badge counts, once-only recording, push hook.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const bcrypt = require('bcryptjs');
const { loggedIn } = require('../helpers/http');
const { TW, NS, TEST_PASSWORD } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const { epochToLocal } = require('../../src/utils/time');
const alerts = require('../../src/services/alerts');
const push = require('../../src/adapters/push');
const m = require('../../src/models');

const TZ = 'America/Vancouver';
let orgId; let site; let siteB; let pos; let gOn; let gOn2; let gOff; let sMissed; let sEarly; let sOff; let sLate; let sEnded;
let admin; let supervisorB; let guard; let nsAdmin; let supId;

async function shift(guardId, minsAgo, siteId = site.id, hours = 6) {
  const start = Date.now() - minsAgo * 60000;
  const s = epochToLocal(start, TZ); const e = epochToLocal(start + hours * 3600000, TZ);
  const [row] = await owner('shifts').insert({ org_id: orgId, site_id: siteId, position_id: pos, guard_id: guardId, date: s.date,
    start_time: s.time, end_time: e.time, status: 'published', published_at: new Date() }).returning('*');
  return row;
}

beforeAll(async () => {
  orgId = (await orgIds()).transworld;
  site = await owner('sites').where({ org_id: orgId, name: 'Main Site' }).first();
  const client = await owner('clients').where({ org_id: orgId }).first();
  [siteB] = await owner('sites').insert({ org_id: orgId, client_id: client.id, name: 'AL Site B' }).returning('*');
  pos = (await owner('positions').where({ org_id: orgId, code: 'D1' }).first()).id;
  [gOn] = await owner('guards').insert({ org_id: orgId, name: 'AL On App' }).returning('*');
  [gOn2] = await owner('guards').insert({ org_id: orgId, name: 'AL On App Two' }).returning('*');
  [gOff] = await owner('guards').insert({ org_id: orgId, name: 'AL Paper Guard' }).returning('*');
  for (const [email, g] of [['al-on@transworld.test', gOn], ['al-on2@transworld.test', gOn2]]) {
    await owner('users').insert({ org_id: orgId, email, name: g.name, role: 'guard', guard_id: g.id, password_hash: await bcrypt.hash(TEST_PASSWORD, 4) });
  }
  sMissed = await shift(gOn.id, 20); // 20 min ago, no clock-in -> missed
  sEarly = await shift(gOn2.id, 5); // 5 min ago -> not yet
  sOff = await shift(gOff.id, 30); // guard not on the app -> never alerted
  sLate = await shift(gOn2.id, 60, siteB.id, 3);
  sEnded = await shift(gOn.id, 8 * 60, site.id, 3); // ended 5 h ago, never clocked in
  await owner('time_entries').insert({ org_id: orgId, shift_id: sLate.id, guard_id: gOn2.id, source: 'app', status: 'open', flags: ['late'],
    recorded_in_at: new Date(Date.now() - 40 * 60000), clock_in: new Date(Date.now() - 40 * 60000) });
  supId = (await owner('users').where({ email: 'supervisor@transworld.test' }).first()).id;
  await owner('site_supervisors').where({ user_id: supId }).del();
  await owner('site_supervisors').insert({ org_id: orgId, site_id: siteB.id, user_id: supId });
  admin = await loggedIn(TW, 'admin@transworld.test');
  supervisorB = await loggedIn(TW, 'supervisor@transworld.test');
  guard = await loggedIn(TW, 'al-on@transworld.test');
  nsAdmin = await loggedIn(NS, 'admin@northshore.test');
});

afterAll(async () => {
  const ids = [sMissed, sEarly, sOff, sLate, sEnded].map((s) => s.id);
  await owner('shift_alerts').whereIn('shift_id', ids).del();
  await owner('time_entries').whereIn('shift_id', ids).del();
  await owner('shift_events').whereIn('shift_id', ids).del();
  await owner('shifts').whereIn('id', ids).del();
  await owner('users').whereIn('email', ['al-on@transworld.test', 'al-on2@transworld.test']).del();
  await owner('guards').whereIn('id', [gOn.id, gOn2.id, gOff.id]).del();
  await owner('site_supervisors').where({ site_id: siteB.id }).del();
  await owner('sites').where({ id: siteB.id }).del();
  push.use({ name: 'off', async notify() { return 0; } });
  await owner.destroy();
});

describe('time clock attention (badge + on-screen alert)', () => {
  it('office: the missed clock-in after 15 min and the late clock-in; not the 5-min shift or the paper guard', async () => {
    const res = await admin.get('/timeclock/attention.json');
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.items.map((i) => [i.id, i]));
    expect(byId[sMissed.id]).toMatchObject({ kind: 'missed', guard: 'AL On App', site: 'Main Site' });
    expect(byId[sMissed.id].minutes).toBeGreaterThanOrEqual(19);
    expect(byId[sLate.id]?.kind).toBe('late');
    expect(byId[sEarly.id]).toBeUndefined();
    expect(byId[sOff.id]).toBeUndefined();
    expect(res.body.count).toBe(res.body.items.length);
  });

  it('a shift that already ended with no clock-in is a review item (badge), not an on-screen alert', async () => {
    const res = await admin.get('/timeclock/attention.json');
    const it = res.body.items.find((i) => i.id === sEnded.id);
    expect(it?.kind).toBe('no_clock_in');
  });

  it('a supervisor sees only their own site; guards and other companies see nothing', async () => {
    const sup = await supervisorB.get('/timeclock/attention.json');
    const ids = sup.body.items.map((i) => i.id);
    expect(ids).toContain(sLate.id);
    expect(ids).not.toContain(sMissed.id);
    expect((await guard.get('/timeclock/attention.json')).status).toBe(403);
    const ns = await nsAdmin.get('/timeclock/attention.json');
    expect(ns.body.items.map((i) => i.id)).not.toContain(sMissed.id);
  });

  it('the Time clock tab has a badge slot and every office page loads the alert script', async () => {
    const page = await admin.get('/dashboard');
    expect(page.text).toContain('data-nav-badge="timeclock"');
    expect(page.text).toContain('/js/features/alerts.js');
  });
});

describe('server check (every minute)', () => {
  it('does nothing for a company whose Time clock module is switched off', async () => {
    const sent = [];
    push.use({ name: 'fake', async notify(msg) { sent.push(msg); return 1; } });
    const org = await m.organizations.findBySlug('transworld');
    expect(await alerts.scanOrg({ ...org, modules: { ...(org.modules || {}), timeclock: false } })).toBe(0);
    expect(sent).toHaveLength(0);
    expect(await owner('shift_alerts').where({ shift_id: sMissed.id })).toHaveLength(0);
  });

  it('records each missed clock-in once and pushes to the office and that site\'s supervisors', async () => {
    const sent = [];
    push.use({ name: 'fake', async notify(msg) { sent.push(msg); return msg.userIds.length; } });
    const org = await m.organizations.findBySlug('transworld');
    expect(await alerts.scanOrg(org)).toBeGreaterThanOrEqual(1);
    const mine = sent.find((x) => x.body.includes('AL On App has not clocked in'));
    expect(mine).toBeTruthy();
    const office = await owner('users').where({ org_id: orgId, active: true }).whereIn('role', ['org_owner', 'org_admin', 'scheduling_officer']).pluck('id');
    expect(mine.userIds.sort()).toEqual(office.sort()); // Main Site has no supervisor assigned
    const rows = await owner('shift_alerts').where({ shift_id: sMissed.id });
    expect(rows).toHaveLength(1);
    expect(rows[0].push_sent).toBe(office.length);
    sent.length = 0;
    await alerts.scanOrg(org);
    expect(sent.find((x) => x.body.includes('AL On App has not'))).toBeUndefined(); // once only
    expect(await owner('shift_alerts').where({ shift_id: sOff.id })).toHaveLength(0);
    expect(await owner('shift_alerts').where({ shift_id: sEarly.id })).toHaveLength(0);
    expect(await owner('shift_alerts').where({ shift_id: sEnded.id })).toHaveLength(0); // no push once the shift has ended
  });

  it('with push off nothing is sent and nothing fails', async () => {
    push.use({ name: 'off', async notify() { return 0; } });
    const org = await m.organizations.findBySlug('transworld');
    await expect(alerts.scanOrg(org)).resolves.toBeGreaterThanOrEqual(0);
  });
});
