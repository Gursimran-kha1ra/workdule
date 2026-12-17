// Login switches from .env: TWO_STEP (off | optional | required), EMAIL_LOGIN_CODE, USER_INVITES.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
const bcrypt = require('bcryptjs');
const { Client, loggedIn } = require('../helpers/http');
const { TW, TEST_PASSWORD } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const features = require('../../src/config/features');
const mailer = require('../../src/adapters/mailer');

let orgId;
const lastMail = () => mailer.sent.at(-1);
const codeFrom = (m) => m.text.match(/login code is (\d{6})/)[1];

beforeAll(async () => {
  orgId = (await orgIds()).transworld;
  await owner('users').insert({ org_id: orgId, email: 'switch-admin@transworld.test', name: 'Switch Admin', role: 'org_admin', password_hash: await bcrypt.hash(TEST_PASSWORD, 4) });
});
afterEach(() => features.reset());
afterAll(async () => {
  await owner('users').whereIn('email', ['switch-admin@transworld.test', 'invited@transworld.test']).del();
  await owner.destroy();
});

describe('TWO_STEP', () => {
  it('off: password only, even for admins and for someone who had set up an app', async () => {
    features.set({ twoStep: 'off' });
    const c = new Client(TW);
    expect((await c.login('switch-admin@transworld.test')).headers.location).toBe('/dashboard');
    expect((await c.get('/dashboard')).status).toBe(200);
    expect((await c.get('/account/two-step/setup')).status).toBe(302); // setup page is closed
  });
  it('optional: not forced, but asked if the user set it up', async () => {
    features.set({ twoStep: 'optional' });
    expect((await new Client(TW).login('switch-admin@transworld.test')).headers.location).toBe('/dashboard');
    features.set({ twoStep: 'required' });
    await loggedIn(TW, 'switch-admin@transworld.test'); // sets up the app
    features.set({ twoStep: 'optional' });
    expect((await new Client(TW).login('switch-admin@transworld.test')).headers.location).toBe('/login/two-step');
  });
  it('required: admins must set it up; officers are not asked', async () => {
    await owner('users').where({ email: 'switch-admin@transworld.test' }).update({ mfa_secret_enc: null, mfa_enabled_at: null });
    expect((await new Client(TW).login('switch-admin@transworld.test')).headers.location).toBe('/account/two-step/setup');
    expect((await new Client(TW).login('officer@transworld.test')).headers.location).toBe('/dashboard');
  });
});

describe('EMAIL_LOGIN_CODE', () => {
  it('emails a 6-digit code after the password; wrong code refused; right code signs in once', async () => {
    features.set({ twoStep: 'off', emailLoginCode: true });
    const c = new Client(TW);
    const res = await c.login('officer@transworld.test');
    expect(res.headers.location).toBe('/login/two-step');
    const mail = lastMail();
    expect(mail.to).toBe('officer@transworld.test');
    const page = await c.get('/login/two-step');
    expect(page.text).toContain('o******@transworld.test');
    expect((await c.get('/dashboard')).status).toBe(302); // not signed in yet
    expect((await c.post('/login/two-step', { code: '000000' })).status).toBe(401);
    expect((await c.post('/login/two-step', { code: codeFrom(mail) })).status).toBe(302);
    expect((await c.get('/dashboard')).status).toBe(200);
    // used codes don't work again
    const d = new Client(TW);
    await d.login('officer@transworld.test');
    const newer = lastMail();
    expect((await d.post('/login/two-step', { code: codeFrom(mail) })).status).toBe(401);
    expect((await d.post('/login/two-step', { code: codeFrom(newer) })).status).toBe(302);
  });
  it('a new code at most once a minute', async () => {
    features.set({ twoStep: 'off', emailLoginCode: true });
    const c = new Client(TW);
    await c.login('diya@transworld.test');
    const before = mailer.sent.length;
    await c.post('/login/two-step/resend');
    expect(mailer.sent.length).toBe(before);
  });
  it('people with an authenticator app (when two-step is on) get the app, not an email', async () => {
    features.set({ twoStep: 'required' });
    await loggedIn(TW, 'switch-admin@transworld.test'); // set up the authenticator app first
    features.set({ twoStep: 'required', emailLoginCode: true });
    const before = mailer.sent.length;
    expect((await new Client(TW).login('switch-admin@transworld.test')).headers.location).toBe('/login/two-step');
    expect(mailer.sent.length).toBe(before);
  });
});

describe('USER_INVITES', () => {
  it('off: the admin types a temporary password', async () => {
    const admin = await loggedIn(TW, 'admin@transworld.test');
    expect((await admin.get('/users/new')).text).toContain('Temporary password');
  });
  it('on: no password field; an invite email lets the person set it; using the link verifies the email', async () => {
    features.set({ userInvites: true });
    const admin = await loggedIn(TW, 'admin@transworld.test');
    expect((await admin.get('/users/new')).text).not.toContain('Temporary password');
    const res = await admin.post('/users', { name: 'Invited Guard', email: 'invited@transworld.test', role: 'guard', active: 'true' });
    expect(res.status).toBe(302);
    const mail = lastMail();
    expect(mail.to).toBe('invited@transworld.test');
    expect(mail.subject).toContain('invited');
    const token = mail.text.match(/\/password\/reset\/([\w-]+)/)[1];
    expect((await new Client(TW).login('invited@transworld.test')).status).toBe(401); // can't log in before setting a password
    const c = new Client(TW);
    expect((await c.get(`/password/reset/${token}`)).text).toContain('Welcome: choose your password');
    expect((await c.post(`/password/reset/${token}`, { password: 'Invited-pass-2026', confirm: 'Invited-pass-2026' })).status).toBe(302);
    expect((await new Client(TW).login('invited@transworld.test', 'Invited-pass-2026')).status).toBe(302);
    expect((await owner('users').where({ email: 'invited@transworld.test' }).first()).email_verified_at).toBeTruthy();
  });
});
