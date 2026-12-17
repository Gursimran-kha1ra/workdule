// Inside one company: roles see and do only what the permission map allows.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const { loggedIn } = require('../helpers/http');
const { TW } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');

let officer; let admin; let guard; let supervisor; let twId;
beforeAll(async () => {
  twId = (await orgIds()).transworld;
  officer = await loggedIn(TW, 'officer@transworld.test');
  admin = await loggedIn(TW, 'admin@transworld.test');
  guard = await loggedIn(TW, 'diya@transworld.test');
  supervisor = await loggedIn(TW, 'supervisor@transworld.test');
});
afterAll(() => owner.destroy());

describe('rates are hidden from scheduling officers', () => {
  it('admin sees rate columns, officer does not', async () => {
    await owner('sites').where({ org_id: twId, name: 'Main Site' }).update({ pay_rate: 22, bill_rate: 34 });
    expect((await admin.get('/sites')).text).toContain('Client bill rate');
    const page = await officer.get('/sites');
    expect(page.status).toBe(200);
    expect(page.text).not.toContain('bill rate');
    expect(page.text).not.toContain('$34.00');
  });

  it('the scheduler cannot edit sites at all (account manager job), so cannot change a rate by posting it', async () => {
    const site = await owner('sites').where({ org_id: twId, name: 'Main Site' }).first();
    expect((await officer.get(`/sites/${site.id}/edit`)).status).toBe(403);
    const res = await officer.post(`/sites/${site.id}`, { name: 'Main Site', client_id: site.client_id, pay_rate: '99', bill_rate: '1', active: 'true' });
    expect(res.status).toBe(403);
    const after = await owner('sites').where({ id: site.id }).first();
    expect(after.pay_rate).toBe(22);
    expect(after.bill_rate).toBe(34);
  });
});

describe('page access by role', () => {
  it.each([
    ['officer', '/users', 403], ['officer', '/positions', 403], ['officer', '/schedule', 200], ['officer', '/guards', 200],
    ['guard', '/dashboard', 403], ['guard', '/schedule', 403], ['guard', '/sites', 403], ['guard', '/me', 200],
    ['supervisor', '/schedule', 200], ['supervisor', '/me', 200], ['supervisor', '/sites/new', 403],
    ['admin', '/users', 200], ['admin', '/me', 403],
  ])('%s GET %s -> %i', async (who, path, status) => {
    const c = { officer, guard, supervisor, admin }[who];
    expect((await c.get(path)).status).toBe(status);
  });

  it('the menu matches the permissions', async () => {
    const page = await officer.get('/schedule');
    expect(page.text).toContain('href="/guards"');
    expect(page.text).not.toContain('href="/users"');
  });
});

describe('user management', () => {
  it('admin cannot create an owner or edit the owner', async () => {
    const res = await admin.post('/users', { name: 'Sneaky', email: 'sneaky@transworld.test', role: 'org_owner', password: 'Long-enough-pass-1' });
    expect([403, 422]).toContain(res.status);
    const ownerUser = await owner('users').where({ email: 'owner@transworld.test' }).first();
    expect((await admin.get(`/users/${ownerUser.id}/edit`)).status).toBe(403);
  });

  it('admin creates a guard login; the password is hashed', async () => {
    const res = await admin.post('/users', { name: 'New Guard', email: 'newguard@transworld.test', role: 'guard', password: 'Long-enough-pass-1', active: 'true' });
    expect(res.status).toBe(302);
    const u = await owner('users').where({ email: 'newguard@transworld.test' }).first();
    expect(u.org_id).toBe(twId);
    expect(u.password_hash).toMatch(/^\$2[aby]\$/);
    await owner('users').where({ id: u.id }).del();
  });

  it('validation errors re-render the form with messages', async () => {
    const res = await admin.post('/sites', { name: '' });
    expect(res.status).toBe(422);
    expect(res.text).toContain('Required');
    expect(res.text).toContain('aria-invalid="true"');
  });

  it('deleting something in use is refused politely', async () => {
    const site = await owner('sites').where({ org_id: twId, name: 'Main Site' }).first();
    const res = await admin.post(`/sites/${site.id}/delete`);
    expect(res.status).toBe(302);
    expect(await owner('sites').where({ id: site.id }).first()).toBeTruthy();
  });
});
