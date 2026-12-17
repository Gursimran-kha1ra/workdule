import { describe, it, expect, afterAll } from 'vitest';
const { Client, loggedIn } = require('../helpers/http');
const { TW, NS, ROOT, TEST_PASSWORD } = require('../helpers/constants');
const { owner } = require('../helpers/db');
const mailer = require('../../src/adapters/mailer');

afterAll(() => owner.destroy());

describe('login', () => {
  it('signs in at the right company and lands on the role home page', async () => {
    const officer = await new Client(TW).login('officer@transworld.test');
    expect(officer.status).toBe(302);
    expect(officer.headers.location).toBe('/dashboard');
    const guard = await new Client(TW).login('diya@transworld.test');
    expect(guard.headers.location).toBe('/me');
    // admins go through two-step login (set up on first login)
    const admin = await new Client(TW).login('admin@transworld.test');
    expect(['/login/two-step', '/account/two-step/setup']).toContain(admin.headers.location);
  });

  it('a company account cannot sign in at another company address', async () => {
    const res = await new Client(NS).login('admin@transworld.test');
    expect(res.status).toBe(401);
    const rootRes = await new Client(ROOT).login('admin@transworld.test');
    expect(rootRes.status).toBe(401);
  });

  it('platform staff sign in only at the root address', async () => {
    expect((await new Client(TW).login('owner@workdule.local')).status).toBe(401);
    const c = await loggedIn(ROOT, 'owner@workdule.local');
    const page = await c.get('/platform/orgs');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Trans World Security');
    expect(page.text).not.toContain('Gurpreet'); // counts only, no personal data
  });

  it('wrong password -> 401 with the same message as unknown email', async () => {
    const a = await new Client(TW).login('admin@transworld.test', 'wrong-password-1');
    const b = await new Client(TW).login('nobody@transworld.test', 'wrong-password-1');
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.text).toContain('Email or password is incorrect');
    expect(b.text).toContain('Email or password is incorrect');
  });

  it('locks the account after 5 failed attempts', async () => {
    const c = new Client(TW);
    for (let i = 0; i < 5; i++) await c.login('supervisor@transworld.test', 'bad-password-xx');
    const res = await c.login('supervisor@transworld.test', TEST_PASSWORD);
    expect(res.status).toBe(401);
    expect(res.text).toContain('locked');
    await owner('users').where({ email: 'supervisor@transworld.test' }).update({ locked_until: null, failed_logins: 0 });
  });

  it('issues a new session id at login (no session fixation)', async () => {
    const c = new Client(TW);
    const before = (await c.get('/login')).headers['set-cookie'];
    await c.token();
    const res = await c.login('officer@transworld.test');
    const after = res.headers['set-cookie'];
    expect(after?.[0]).toMatch(/^wd\.sid=/);
    expect(after?.[0]).not.toBe(before?.[0]);
  });

  it('rejects posts without a CSRF token', async () => {
    const res = await new Client(TW).post('/login', { email: 'admin@transworld.test', password: TEST_PASSWORD }, { csrf: false });
    expect(res.status).toBe(403);
  });

  it('logout ends the session', async () => {
    const c = await loggedIn(TW, 'officer@transworld.test');
    expect((await c.get('/schedule')).status).toBe(200);
    await c.post('/logout');
    const res = await c.get('/schedule');
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^\/login/);
  });

  it('ignores unsafe ?next= redirects', async () => {
    const c = new Client(TW);
    const res = await c.post('/login', { email: 'officer@transworld.test', password: TEST_PASSWORD, next: '//evil.example/x' });
    expect(res.headers.location).toBe('/dashboard');
  });
});

describe('password reset', () => {
  const lastLink = () => mailer.sent.at(-1)?.text.match(/\/password\/reset\/([\w-]+)/)?.[1];

  it('full flow: request, email link, new password, old one stops working', async () => {
    const c = new Client(TW);
    await c.post('/password/forgot', { email: 'officer@transworld.test' });
    const token = lastLink();
    expect(token).toBeTruthy();
    expect((await c.get(`/password/reset/${token}`)).text).toContain('New password');
    const res = await c.post(`/password/reset/${token}`, { password: 'Brand-new-pass-2026', confirm: 'Brand-new-pass-2026' });
    expect(res.status).toBe(302);
    expect((await new Client(TW).login('officer@transworld.test')).status).toBe(401);
    expect((await new Client(TW).login('officer@transworld.test', 'Brand-new-pass-2026')).status).toBe(302);
    // token works once
    expect((await c.get(`/password/reset/${token}`)).text).toContain('expired');
    // restore
    const again = new Client(TW);
    await again.post('/password/forgot', { email: 'officer@transworld.test' });
    await again.post(`/password/reset/${lastLink()}`, { password: TEST_PASSWORD, confirm: TEST_PASSWORD });
  });

  it('does not reveal whether an email exists', async () => {
    const before = mailer.sent.length;
    const res = await new Client(TW).post('/password/forgot', { email: 'nobody@transworld.test' });
    expect(res.text).toContain('If that email has an account');
    expect(mailer.sent.length).toBe(before);
  });

  it('a Trans World reset link does not work at North Shore', async () => {
    await new Client(TW).post('/password/forgot', { email: 'admin@transworld.test' });
    const token = lastLink();
    const res = await new Client(NS).get(`/password/reset/${token}`);
    expect(res.text).toContain('expired');
    const post = await new Client(NS).post(`/password/reset/${token}`, { password: 'Hijack-attempt-123', confirm: 'Hijack-attempt-123' });
    expect(post.status).toBe(410);
  });
});
