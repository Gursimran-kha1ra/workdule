// Two-step login for owners and admins.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const bcrypt = require('bcryptjs');
const { Client, loggedIn, mfaCode } = require('../helpers/http');
const { TW, NS, TEST_PASSWORD } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const totp = require('../../src/services/totp');
const { decrypt } = require('../../src/utils/crypto');

const EMAIL = 'mfa-admin@transworld.test';
let orgId; let userId;

beforeAll(async () => {
  orgId = (await orgIds()).transworld;
  [{ id: userId }] = await owner('users').insert({ org_id: orgId, email: EMAIL, name: 'MFA Admin', role: 'org_admin', password_hash: await bcrypt.hash(TEST_PASSWORD, 4) }).returning('id');
});
afterAll(async () => {
  await owner('users').where({ id: userId }).del();
  await owner.destroy();
});

describe('two-step login', () => {
  let recovery;

  it('an admin must set it up before using anything; the secret is stored encrypted', async () => {
    const c = new Client(TW);
    const login = await c.login(EMAIL);
    expect(login.headers.location).toBe('/account/two-step/setup');
    const dash = await c.get('/dashboard');
    expect(dash.status).toBe(302);
    expect(dash.headers.location).toBe('/account/two-step/setup');
    const page = await c.get('/account/two-step/setup');
    expect(page.text).toContain('<svg');
    const secret = page.text.match(/<code class="fs-6">([A-Z2-7 ]+)<\/code>/)[1].replace(/ /g, '');
    const wrong = await c.post('/account/two-step/setup', { code: '000000' });
    expect(wrong.status).toBe(422);
    const ok = await c.post('/account/two-step/setup', { code: totp.codeAt(secret, totp.stepAt()) });
    expect(ok.status).toBe(200);
    recovery = [...ok.text.matchAll(/<li>([a-z0-9]{4}-[a-z0-9]{4})<\/li>/g)].map((x) => x[1]);
    expect(recovery).toHaveLength(10);
    expect((await c.get('/dashboard')).status).toBe(200);
    const row = await owner('users').where({ id: userId }).first();
    expect(row.mfa_secret_enc).not.toContain(secret);
    expect(decrypt(row.mfa_secret_enc)).toBe(secret);
    expect(row.mfa_recovery_hashes).toHaveLength(10);
    expect(row.mfa_recovery_hashes).not.toContain(recovery[0]);
  });

  it('the password alone does not sign you in', async () => {
    const c = new Client(TW);
    const res = await c.login(EMAIL);
    expect(res.headers.location).toBe('/login/two-step');
    const dash = await c.get('/dashboard');
    expect(dash.status).toBe(302);
    expect(dash.headers.location).toMatch(/^\/login/);
    expect((await c.post('/login/two-step', { code: '123456' })).status).toBe(401);
    const good = await c.post('/login/two-step', { code: await mfaCode(EMAIL) });
    expect(good.status).toBe(302);
    expect((await c.get('/dashboard')).status).toBe(200);
  });

  it('a code cannot be used twice', async () => {
    const code = await mfaCode(EMAIL);
    const a = new Client(TW);
    await a.login(EMAIL);
    expect((await a.post('/login/two-step', { code })).status).toBe(302);
    const b = new Client(TW);
    await b.login(EMAIL);
    expect((await b.post('/login/two-step', { code })).status).toBe(401);
  });

  it('five wrong codes end the attempt', async () => {
    const c = new Client(TW);
    await c.login(EMAIL);
    for (let i = 0; i < 4; i++) expect((await c.post('/login/two-step', { code: '000000' })).status).toBe(401);
    const fifth = await c.post('/login/two-step', { code: '000000' });
    expect(fifth.status).toBe(302);
    expect(fifth.headers.location).toBe('/login');
    expect((await c.post('/login/two-step', { code: await mfaCode(EMAIL) })).headers.location).toBe('/login');
  });

  it('a recovery code works once', async () => {
    const c = new Client(TW);
    await c.login(EMAIL);
    expect((await c.post('/login/two-step', { code: recovery[0] })).status).toBe(302);
    const d = new Client(TW);
    await d.login(EMAIL);
    expect((await d.post('/login/two-step', { code: recovery[0] })).status).toBe(401);
  });

  it('a pending login at Trans World cannot be finished at North Shore', async () => {
    const c = new Client(TW);
    await c.login(EMAIL);
    const res = await c.as(NS).post('/login/two-step', { code: await mfaCode(EMAIL) });
    expect(res.headers.location).toBe('/login');
  });

  it('officers and guards are not asked for a second step', async () => {
    expect((await new Client(TW).login('officer@transworld.test')).headers.location).toBe('/dashboard');
  });

  it('another admin can reset it (lost phone); the user sets it up again', async () => {
    const owner2 = await loggedIn(TW, 'owner@transworld.test');
    expect((await owner2.get(`/users/${userId}/edit`)).text).toContain('Reset two-step login');
    expect((await owner2.post(`/users/${userId}/mfa-reset`)).status).toBe(302);
    const row = await owner('users').where({ id: userId }).first();
    expect([row.mfa_secret_enc, row.mfa_enabled_at]).toEqual([null, null]);
    expect((await new Client(TW).login(EMAIL)).headers.location).toBe('/account/two-step/setup');
    // and nobody can reset their own
    const self = await loggedIn(TW, 'owner@transworld.test');
    const me = await owner('users').where({ email: 'owner@transworld.test' }).first();
    expect((await self.post(`/users/${me.id}/mfa-reset`)).status).toBe(403);
  });
});
