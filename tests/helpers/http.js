// A small HTTP client for tests: keeps cookies, sends the Host header for the chosen company,
// and adds the CSRF token to POSTs automatically.
const request = require('supertest');
const { createApp } = require('../../src/app');
const { TEST_PASSWORD } = require('./constants');
const totp = require('../../src/services/totp');
const { decrypt } = require('../../src/utils/crypto');

let app;
const getApp = () => (app ??= createApp());

const csrfFrom = (html) => (String(html).match(/name="csrf-token" content="([^"]*)"/) || [])[1];

class Client {
  constructor(host) {
    this.host = host;
    this.agent = request.agent(getApp());
  }
  get(path) { return this.agent.get(path).set('Host', this.host).redirects(0); }
  async token() {
    let res = await this.get('/password/forgot');
    if (res.status === 302) res = await this.get(res.headers.location); // e.g. two-step setup gate
    return csrfFrom(res.text);
  }
  async post(path, data = {}, { csrf = true } = {}) {
    const body = { ...data };
    if (csrf && body._csrf === undefined) body._csrf = await this.token();
    return this.agent.post(path).set('Host', this.host).type('form').send(body).redirects(0);
  }
  async login(email, password = TEST_PASSWORD) {
    const res = await this.post('/login', { email, password });
    return res;
  }
  /** Use another company's address with this client's cookies (simulates a stolen/reused cookie). */
  as(host) {
    const c = Object.create(Client.prototype);
    c.host = host;
    c.agent = this.agent;
    return c;
  }
}

/** Current valid code for a user who has two-step login on. Resets replay protection first (tests only). */
async function mfaCode(email, host) {
  const { owner } = require('./db');
  const q = owner('users').whereRaw('lower(email) = lower(?)', [email]);
  if (host === 'localhost') q.whereNull('org_id');
  const u = await q.first();
  await owner('users').where({ id: u.id }).update({ mfa_last_step: null });
  return totp.codeAt(decrypt(u.mfa_secret_enc), totp.stepAt());
}

/** Signed-in client. Completes two-step login, setting it up first if the role requires it. */
async function loggedIn(host, email, password) {
  const c = new Client(host);
  let res = await c.login(email, password);
  if (res.status !== 302) throw new Error(`login failed for ${email} at ${host}: ${res.status}`);
  if (res.headers.location === '/login/two-step') {
    res = await c.post('/login/two-step', { code: await mfaCode(email, host) });
    if (res.status !== 302) throw new Error(`two-step failed for ${email}: ${res.status}`);
  } else if (res.headers.location === '/account/two-step/setup') {
    const page = await c.get('/account/two-step/setup');
    const secret = page.text.match(/<code class="fs-6">([A-Z2-7 ]+)<\/code>/)[1].replace(/ /g, '');
    const done = await c.post('/account/two-step/setup', { code: totp.codeAt(secret, totp.stepAt()) });
    if (done.status !== 200) throw new Error(`two-step setup failed for ${email}: ${done.status}`);
    c.recoveryCodes = [...done.text.matchAll(/<li>([a-z0-9]{4}-[a-z0-9]{4})<\/li>/g)].map((x) => x[1]);
  }
  return c;
}

module.exports = { Client, loggedIn, getApp, csrfFrom, mfaCode };
