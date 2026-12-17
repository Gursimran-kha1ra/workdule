// Phase 4: Noorix Labs panel, plans and module switches, company roles, Google address search.
// Uses its own company ("p4co", created through the panel) so switching modules never disturbs
// the Trans World tests running at the same time.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const { Client, loggedIn } = require('../helpers/http');
const { TW, ROOT, TEST_PASSWORD } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const { hashPassword } = require('../../src/services/authService');
const geocoder = require('../../src/adapters/geocoder');
const { MODULES } = require('../../src/modules');

const P4 = 'p4co.localhost';
let ops; let boss; let org; let guardUser; let twAdmin; let site; let guardRow;

/** POST with repeated fields (perms=a&perms=b), as a browser sends checkboxes. */
async function postRaw(c, path, pairs) {
  const body = new URLSearchParams([['_csrf', await c.token()], ...pairs]).toString();
  return c.agent.post(path).set('Host', c.host).type('form').send(body).redirects(0);
}
const setModule = (key, setting) => ops.post(`/platform/orgs/${org.id}/modules/${key}`, { setting });
const counts = async () => ({
  shifts: Number((await owner('shifts').where({ org_id: org.id }).count('* as n').first()).n),
  entries: Number((await owner('time_entries').where({ org_id: org.id }).count('* as n').first()).n),
});

beforeAll(async () => {
  ops = await loggedIn(ROOT, 'owner@workdule.local');
  twAdmin = await loggedIn(TW, 'admin@transworld.test');
});
afterAll(async () => { geocoder.useGoogle(null); geocoder.setFetch(null); await owner.destroy(); });

describe('Noorix Labs panel: new company', () => {
  it('refuses a taken address and shows the problems', async () => {
    const res = await ops.post('/platform/orgs', { name: 'Copy', slug: 'transworld', timezone: 'America/Vancouver', payCycle: 'semi_monthly', plan: 'basic', adminName: 'X', adminEmail: 'x@x.test' });
    expect(res.status).toBe(422);
    expect(res.text).toMatch(/already exists/);
  });
  it('creates the company with its Owner; the first password is shown once and works', async () => {
    const res = await ops.post('/platform/orgs', { name: 'P4 Security Co', slug: 'p4co', timezone: 'America/Vancouver', payCycle: 'biweekly', plan: 'basic', adminName: 'Pat Owner', adminEmail: 'pat@p4co.test' });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const password = res.text.match(/<code class="fs-5" data-secret>([^<]+)<\/code>/)[1];
    org = await owner('organizations').where({ slug: 'p4co' }).first();
    expect(org).toMatchObject({ plan: 'basic', pay_cycle: 'biweekly', status: 'active' });
    expect(await owner('audit_log').whereNull('org_id').where({ action: 'org.created', entity_id: org.id }).first()).toBeTruthy();
    boss = await loggedIn(P4, 'pat@p4co.test', password);
    expect((await boss.get('/roles')).status).toBe(200);

    // a site, a guard with a login, a shift and a time entry, to prove switching off deletes nothing
    const [pos] = await owner('positions').where({ org_id: org.id }).limit(1);
    const [client] = await owner('clients').insert({ org_id: org.id, name: 'P4 Client' }).returning('*');
    [site] = await owner('sites').insert({ org_id: org.id, client_id: client.id, name: 'P4 Site', latitude: 49.28, longitude: -123.12 }).returning('*');
    [guardRow] = await owner('guards').insert({ org_id: org.id, name: 'P4 Guard', status: 'active' }).returning('*');
    await owner('users').insert({ org_id: org.id, email: 'g@p4co.test', name: 'P4 Guard', role: 'guard', guard_id: guardRow.id, password_hash: await hashPassword(TEST_PASSWORD) });
    const [shift] = await owner('shifts').insert({ org_id: org.id, site_id: site.id, position_id: pos.id, guard_id: guardRow.id, date: '2026-12-20', start_time: '08:00', end_time: '16:00', status: 'published' }).returning('*');
    await owner('time_entries').insert({ org_id: org.id, shift_id: shift.id, guard_id: guardRow.id, source: 'manual', note: 'P4 entry' });
    guardUser = await loggedIn(P4, 'g@p4co.test');
  });
  it('a company address cannot reach the panel', async () => {
    expect((await boss.get('/platform/orgs')).status).toBe(404);
    expect((await twAdmin.post(`/platform/orgs/${org.id}/plan`, { plan: 'premium' })).status).toBe(404);
    expect((await owner('organizations').where({ id: org.id }).first()).plan).toBe('basic');
  });
});

describe('module switches', () => {
  const PAGE = { timeclock: '/timeclock', open_shifts: '/requests', requirements: '/coverage', payroll: '/payroll', availability: () => `/guards/${guardRow.id}/availability` };
  const path = (k) => (typeof PAGE[k] === 'function' ? PAGE[k]() : PAGE[k]);

  it('every switchable module has a page in this test (a new module must be added here)', () => {
    for (const m of MODULES.filter((x) => !x.core && x.key !== 'google_maps')) expect(PAGE[m.key], m.key).toBeTruthy();
  });

  it('all modules off: only the core works, for office and guards; nothing is deleted', async () => {
    const before = await counts();
    for (const m of MODULES.filter((x) => !x.core)) expect((await setModule(m.key, 'off')).status).toBe(302);
    for (const k of Object.keys(PAGE)) expect((await boss.get(path(k))).status, k).toBe(403);
    for (const p of ['/schedule', '/sites', '/guards', '/users', '/roles', '/dashboard']) expect((await boss.get(p)).status, p).toBe(200);
    const dash = await boss.get('/dashboard');
    expect(dash.text).not.toContain('href="/timeclock"');
    expect(dash.text).not.toContain('href="/payroll"');
    const me = await guardUser.get('/me');
    expect(me.status).toBe(200);
    expect(me.text).not.toContain('id="clockH"');
    expect(me.text).not.toContain('href="/me/open-shifts"');
    expect((await guardUser.get('/me/open-shifts')).status).toBe(403);
    expect((await guardUser.get('/me/availability')).status).toBe(403);
    expect((await guardUser.post('/me/clock', { action: 'in', lat: '49.28', lng: '-123.12', accuracy: '5' })).status).toBe(403);
    expect(await counts()).toEqual(before);
    // Trans World is not affected
    expect((await twAdmin.get('/timeclock')).status).toBe(200);
  });

  it('back to the plan: everything returns with its data', async () => {
    for (const m of MODULES.filter((x) => !x.core)) await setModule(m.key, 'plan');
    for (const k of Object.keys(PAGE)) expect((await boss.get(path(k))).status, k).toBe(200);
    expect((await guardUser.get('/me')).text).toContain('id="clockH"');
    expect((await boss.get('/timeclock?from=2026-12-20&to=2026-12-20&filter=all')).status).toBe(200);
  });

  it.each(Object.keys(PAGE))('%s off hides only its own pages', async (key) => {
    await setModule(key, 'off');
    try {
      for (const k of Object.keys(PAGE)) expect((await boss.get(path(k))).status, `${key} off: ${k}`).toBe(k === key ? 403 : 200);
    } finally { await setModule(key, 'plan'); }
  });

  it('the company page in the panel shows the switches and the change history', async () => {
    const page = await ops.get(`/platform/orgs/${org.id}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="ms_google_maps"');
    expect(page.text).toMatch(/module<\/strong> payroll → plan/);
    for (const p of ['/platform/orgs', '/platform/plans', '/platform/orgs/new']) expect((await ops.get(p)).status, p).toBe(200);
  });

  it('core cannot be switched; changes are audited', async () => {
    expect((await setModule('core', 'off')).status).toBe(422);
    const rows = await owner('audit_log').whereNull('org_id').where({ action: 'org.module', entity_id: org.id });
    expect(rows.length).toBeGreaterThan(5);
  });
});

describe('company roles', () => {
  let hrKey; let hr; let adm;
  it('the Owner makes an HR role and gives it to someone', async () => {
    const res = await postRaw(boss, '/roles', [['label', 'HR'], ['scope', 'all'], ['perms', 'dashboard.view'], ['perms', 'guards.view'], ['perms', 'users.manage']]);
    expect(res.status).toBe(302);
    hrKey = (await owner('org_roles').where({ org_id: org.id, label: 'HR' }).first()).key;
    expect(hrKey).toMatch(/^c_[0-9a-f]{10}$/);
    const add = await boss.post('/users', { name: 'Hana HR', email: 'hr@p4co.test', role: hrKey, password: 'Long-enough-pass-1', active: 'true' });
    expect(add.status).toBe(302);
    hr = await loggedIn(P4, 'hr@p4co.test', 'Long-enough-pass-1');
    expect(await owner('audit_log').where({ org_id: org.id, action: 'role.create' }).first()).toBeTruthy();
  });
  it('HR adds logins but can only give roles within its own permissions', async () => {
    expect((await hr.get('/users')).status).toBe(200);
    expect((await hr.get('/roles')).status).toBe(403);
    expect((await hr.get('/payroll')).status).toBe(403);
    const form = await hr.get('/users/new');
    expect(form.text).toContain('value="guard"');
    expect(form.text).not.toContain('value="org_admin"');
    expect(form.text).not.toContain('value="scheduling_officer"');
    const bad = await hr.post('/users', { name: 'Sneaky', email: 'sneaky@p4co.test', role: 'org_admin', password: 'Long-enough-pass-1', active: 'true' });
    expect(bad.status).toBe(403);
    expect(await owner('users').where({ email: 'sneaky@p4co.test' }).first()).toBeUndefined();
    const ok = await hr.post('/users', { name: 'New Guard', email: 'newg@p4co.test', role: 'guard', password: 'Long-enough-pass-1', active: 'true' });
    expect(ok.status).toBe(302);
    // and cannot touch the Owner
    const pat = await owner('users').where({ email: 'pat@p4co.test' }).first();
    expect((await hr.get(`/users/${pat.id}/edit`)).status).toBe(403);
  });
  it('an Admin cannot give what they do not have, nor edit their own role, the Owner or the Guard', async () => {
    await boss.post('/users', { name: 'Ada Admin', email: 'ada@p4co.test', role: 'org_admin', password: 'Long-enough-pass-1', active: 'true' });
    adm = await loggedIn(P4, 'ada@p4co.test', 'Long-enough-pass-1');
    const res = await postRaw(adm, '/roles', [['label', 'Boss maker'], ['perms', 'settings.manage']]);
    expect(res.status).toBe(403);
    expect(await owner('org_roles').where({ org_id: org.id, label: 'Boss maker' }).first()).toBeUndefined();
    for (const k of ['org_admin', 'org_owner', 'guard']) expect((await adm.get(`/roles/${k}/edit`)).status, k).toBe(403);
    expect((await postRaw(adm, '/roles/org_admin', [['label', 'Admin'], ['perms', 'settings.manage']])).status).toBe(403);
    expect(await owner('org_roles').where({ org_id: org.id, key: 'org_admin' }).first()).toBeUndefined();
  });
  it('the Owner changes a built-in role for this company only, and can put it back', async () => {
    const { defaultPerms } = require('../../src/services/roles');
    const keep = defaultPerms('org_admin').filter((p) => p !== 'payroll.view');
    expect((await postRaw(boss, '/roles/org_admin', [['label', 'Admin'], ['scope', 'all'], ...keep.map((p) => ['perms', p])])).status).toBe(302);
    expect((await adm.get('/payroll')).status).toBe(403);
    expect((await twAdmin.get('/payroll')).status).toBe(200); // Trans World's admins unchanged
    expect((await boss.post('/roles/org_admin/reset')).status).toBe(302);
    expect((await adm.get('/payroll')).status).toBe(200);
  });
  it('a role in use cannot be deleted; an unused one can', async () => {
    await boss.post(`/roles/${hrKey}/reset`);
    expect(await owner('org_roles').where({ org_id: org.id, key: hrKey }).first()).toBeTruthy();
    const hrUser = await owner('users').where({ email: 'hr@p4co.test' }).first();
    await owner('users').where({ id: hrUser.id }).update({ role: 'guard' });
    await boss.post(`/roles/${hrKey}/reset`);
    expect(await owner('org_roles').where({ org_id: org.id, key: hrKey }).first()).toBeUndefined();
  });
  it('a login whose role no longer exists gets no pages, and no redirect loop', async () => {
    await owner('users').where({ email: 'newg@p4co.test' }).update({ role: 'c_0000000000' });
    const c = new Client(P4);
    const res = await c.login('newg@p4co.test', 'Long-enough-pass-1');
    expect(res.headers.location).toBe('/no-access');
    expect((await c.get('/no-access')).status).toBe(403);
    expect((await c.get('/schedule')).status).toBe(403);
    expect((await c.get('/me')).status).toBe(403);
  });
});

describe('Google address search and satellite map', () => {
  const session = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const suggest = async (c, body) => c.agent.post('/sites/places/suggest').set('Host', P4).set('x-csrf-token', await c.token()).set('Accept', 'application/json').send(body);
  const details = async (c, body) => c.agent.post('/sites/places/details').set('Host', P4).set('x-csrf-token', await c.token()).set('Accept', 'application/json').send(body);

  it('off (basic plan): no suggestions endpoint, free map, strict page security', async () => {
    geocoder.useGoogle('srv', 'map');
    expect((await suggest(boss, { input: '88 Pacific', session })).status).toBe(404);
    const page = await boss.get('/sites/new');
    expect(page.text).not.toContain('data-gkey');
    expect(page.text).not.toContain('data-suggest');
    expect(page.headers['content-security-policy']).not.toContain('unsafe-eval');
  });
  it('on: suggestions and the exact pin come from Google through the server', async () => {
    await setModule('google_maps', 'on');
    geocoder.setFetch(async (url) => ({ ok: true, status: 200, json: async () => (String(url).includes(':autocomplete')
      ? { suggestions: [{ placePrediction: { placeId: 'ChIJabc1234567', text: { text: '88 Pacific Blvd, Vancouver, BC' }, structuredFormat: { mainText: { text: '88 Pacific Blvd' }, secondaryText: { text: 'Vancouver, BC' } } } }] }
      : { id: 'ChIJabc1234567', formattedAddress: '88 Pacific Blvd, Vancouver, BC V6Z 2R6', location: { latitude: 49.2741, longitude: -123.1139 } }) }));
    const s = await suggest(boss, { input: '88 Pacific', session });
    expect(s.status).toBe(200);
    expect(s.body.suggestions[0]).toMatchObject({ placeId: 'ChIJabc1234567', main: '88 Pacific Blvd' });
    const d = await details(boss, { placeId: 'ChIJabc1234567', session });
    expect(d.body.result).toEqual({ lat: 49.2741, lng: -123.1139, label: '88 Pacific Blvd, Vancouver, BC V6Z 2R6' });
    expect((await details(boss, { placeId: '../../x', session })).status).toBe(422);
    expect((await suggest(guardUser, { input: '88 Pacific', session })).status).toBe(403);
  });
  it('on: the site form gets the satellite map with a per-request nonce policy', async () => {
    const page = await boss.get(`/sites/${site.id}/edit`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('data-gkey="map"');
    expect(page.text).toContain('data-suggest="1"');
    const csp = page.headers['content-security-policy'];
    const nonce = csp.match(/'nonce-([^']+)'/)[1];
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).toMatch(/worker-src 'self'/); // the installable app's service worker still registers
    expect(page.text).toContain(`nonce="${nonce}" type="module" src="/js/features/site-map.js"`);
    // other pages keep the strict policy
    expect((await boss.get('/sites')).headers['content-security-policy']).not.toContain('nonce-');
  });
  it('a Google failure is reported in plain words', async () => {
    geocoder.setFetch(async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'API key not valid' } }) }));
    const s = await suggest(boss, { input: '88 Pacific', session });
    expect(s.status).toBe(502);
    expect(s.body.error).toMatch(/API key not valid/);
  });
});

describe('suspend and reactivate', () => {
  it('needs the company address typed to suspend; suspended companies cannot sign in; data kept', async () => {
    await ops.post(`/platform/orgs/${org.id}/status`, { status: 'suspended', confirm: 'wrong' });
    expect((await owner('organizations').where({ id: org.id }).first()).status).toBe('active');
    await ops.post(`/platform/orgs/${org.id}/status`, { status: 'suspended', confirm: 'p4co' });
    expect((await new Client(P4).get('/login')).status).toBe(403);
    expect((await boss.get('/schedule')).status).toBe(403);
    await ops.post(`/platform/orgs/${org.id}/status`, { status: 'active' });
    expect((await boss.get('/schedule')).status).toBe(200);
    expect((await orgIds()).p4co).toBe(org.id);
  });
});
