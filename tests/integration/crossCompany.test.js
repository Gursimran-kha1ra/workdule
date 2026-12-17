// The Phase 0 gate: on EVERY route, one company can never see or change another's data.
// Routes are read from the live router, so a route added later is tested automatically;
// a new public route must be added to PUBLIC below on purpose.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const routes = require('../../src/routes');
const { Client, loggedIn } = require('../helpers/http');
const { TW, NS, ROOT } = require('../helpers/constants');
const { owner, orgIds, sampleIds } = require('../helpers/db');

const PUBLIC = new Set(['GET /', 'POST /find', 'GET /login', 'POST /login', 'POST /logout',
  'GET /password/forgot', 'POST /password/forgot', 'GET /password/reset/:token', 'POST /password/reset/:token',
  // two-step login steps: only reachable with a pending login (tested in mfa.test.js)
  'GET /login/two-step', 'POST /login/two-step', 'GET /account/two-step/setup', 'POST /account/two-step/setup']);
const NS_MARKERS = ['NS-Secret', 'NS-Zed', 'NS-Yara', 'Harbour Mall', 'North Shore', 'northshore.test', '31.50'];
// Which table a route's :id points at (first match wins). Anything else: the first URL segment.
const ID_TABLE = [
  [/^\/messages\//, 'message_logs'],
  [/^\/queries\//, 'hours_queries'],
  [/^\/timeclock\//, 'shifts'],
  [/^\/requests\//, 'open_shift_requests'],
  [/^\/me\/shifts\//, 'shifts'],
  [/^\/me\/open-shifts\//, 'shifts'],
  [/^\/me\/requests\//, 'open_shift_requests'],
  [/^\/me\/availability\//, 'availability'],
  [/^\/pickups\//, 'shifts'],
  [/^\/roles\//, 'org_roles'],
  [/^\/platform\/orgs\//, 'organizations'],
];
const tableOf = (path) => (ID_TABLE.find(([re]) => re.test(path)) || [null, path.split('/')[1]])[1];
const nsIdFor = (path) => ns[tableOf(path)] ?? ns[path.split('/')[1]];

function collect(stack, prefix = '') {
  const out = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        out.push({ method: method.toUpperCase(), path: (prefix + layer.route.path).replace(/\/$/, '') || '/' });
      }
    } else if (layer.handle?.stack) {
      const mount = typeof layer.rawPath === 'string' && layer.rawPath !== '/' ? layer.rawPath : '';
      out.push(...collect(layer.handle.stack, prefix + mount));
    }
  }
  return out;
}
const ALL = collect(routes.stack);
const PRIVATE = ALL.filter((r) => !PUBLIC.has(`${r.method} ${r.path}`));
const isPlatform = (r) => r.path.startsWith('/platform');
const hasParam = (path) => /:(id|key)\b/.test(path);
// org_roles are addressed by key inside a company, everything else by id.
const rowOf = (table, id) => (table === 'org_roles' ? owner(table).where({ org_id: ids.northshore, key: id }).first() : owner(table).where({ id }).first());

let ids; let ns; let twAdmin; let nsAdmin; let twOwner;
beforeAll(async () => {
  ids = await orgIds();
  ns = await sampleIds(ids.northshore);
  ns.organizations = ids.northshore;
  twAdmin = await loggedIn(TW, 'admin@transworld.test');
  twOwner = await loggedIn(TW, 'owner@transworld.test');
  nsAdmin = await loggedIn(NS, 'admin@northshore.test');
});
afterAll(() => owner.destroy());

const fill = (path, id) => path.replace(':id', id).replace(':key', id).replace(':module', 'google_maps').replace(':taskId', ns.taskId).replace(':rateId', ns.rateId).replace(':availId', ns.availability);

describe('route inventory', () => {
  it('finds the routes (sanity check of the walker)', () => {
    expect(PRIVATE.length).toBeGreaterThan(30);
    expect(ALL.map((r) => `${r.method} ${r.path}`)).toContain('GET /sites/:id/edit');
    expect(ALL.map((r) => `${r.method} ${r.path}`)).toContain('POST /users/:id/delete');
  });
});

describe.each(PRIVATE.filter((r) => r.method === 'GET'))('GET $path', (r) => {
  const host = isPlatform(r) ? ROOT : TW;
  const anonStatus = isPlatform(r) ? [302] : [302];

  it('anonymous -> sent to login', async () => {
    const res = await new Client(host).get(fill(r.path, nsIdFor(r.path) || '00000000-0000-4000-8000-000000000000'));
    expect(anonStatus).toContain(res.status);
    expect(res.headers.location).toMatch(/^\/login/);
  });

  it('North Shore session presented at Trans World address -> treated as signed out', async () => {
    if (isPlatform(r)) return;
    const res = await nsAdmin.as(TW).get(fill(r.path, nsIdFor(r.path) || ns.sites));
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^\/login/);
  });

  it('Trans World owner asking for North Shore data -> 404 / no access, and no North Shore text', async () => {
    if (isPlatform(r)) {
      const res = await twOwner.get(r.path);
      expect([302, 404]).toContain(res.status); // platform console is not reachable from a company address
      return;
    }
    const hasId = hasParam(r.path);
    const res = await twOwner.get(hasId ? fill(r.path, nsIdFor(r.path)) : r.path);
    if (hasId) expect(res.status).toBe(404);
    else expect([200, 403, 422]).toContain(res.status); // 422: a GET without a cycle is a validation error, not data
    for (const mk of NS_MARKERS) expect(res.text, `leaked "${mk}" on ${r.path}`).not.toContain(mk);
  });
});

describe.each(PRIVATE.filter((r) => r.method === 'POST'))('POST $path', (r) => {
  it('anonymous -> sent to login, nothing written', async () => {
    const res = await new Client(isPlatform(r) ? ROOT : TW).post(fill(r.path, nsIdFor(r.path) || ns.sites), { name: 'Anon write' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^\/login/);
  });

  it('North Shore session at Trans World address -> signed out, nothing written', async () => {
    const res = await nsAdmin.as(TW).post(fill(r.path, nsIdFor(r.path) || ns.sites), { name: 'Cross write' });
    // Platform routes do not exist on a company address at all (404); company routes see a signed-out user.
    if (isPlatform(r)) { expect(res.status).toBe(404); return; }
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^\/login/);
  });

  it('Trans World owner targeting a North Shore record -> 404 and the record is unchanged', async () => {
    if (!hasParam(r.path)) return;
    const table = tableOf(r.path);
    const id = nsIdFor(r.path);
    expect(id, `no North Shore sample row for ${r.path} (add one in seedDemoOrg)`).toBeTruthy();
    const before = await rowOf(table, id);
    const res = await twOwner.post(fill(r.path, id), { name: 'Hijacked', email: 'hijack@x.test', role: 'guard', status: 'active', client_id: ns.clients, code: 'HIJ' });
    expect([403, 404], `${r.path} answered ${res.status}`).toContain(res.status); // refused either way
    const after = await rowOf(table, id);
    expect(after).toEqual(before);
  });
});

describe('creating rows that point at another company', () => {
  it('a Trans World site cannot be attached to a North Shore client', async () => {
    const res = await twAdmin.post('/sites', { name: 'Smuggled site', client_id: ns.clients });
    expect(res.status).toBe(422);
    expect(await owner('sites').where({ name: 'Smuggled site' }).first()).toBeUndefined();
  });
  it('a Trans World user cannot be linked to a North Shore guard', async () => {
    const res = await twAdmin.post('/users', { name: 'X', email: 'x-link@transworld.test', role: 'guard', guard_id: ns.guards, password: 'Long-enough-pass-1' });
    expect(res.status).toBe(422);
    expect(await owner('users').where({ email: 'x-link@transworld.test' }).first()).toBeUndefined();
  });
  it('org_id in a form is ignored', async () => {
    const res = await twAdmin.post('/teams', { name: 'Org smuggle team', org_id: ids.northshore });
    expect(res.status).toBe(302);
    const row = await owner('teams').where({ name: 'Org smuggle team' }).first();
    expect(row.org_id).toBe(ids.transworld);
    await owner('teams').where({ id: row.id }).del();
  });
});
