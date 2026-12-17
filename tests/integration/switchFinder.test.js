// Local "Switch" link: with a signed-in user, /?org= must show the company finder, not the console.
import { describe, it, expect, afterAll } from 'vitest';
const { loggedIn } = require('../helpers/http');
const { ROOT } = require('../helpers/constants');
const { owner } = require('../helpers/db');
const env = require('../../src/config/env');

afterAll(async () => { await owner.destroy(); });

describe('Switch on a company login shows the finder', () => {
  it('a signed-in platform owner who clicks Switch (/?org=) sees the company finder', async () => {
    if (!env.ALLOW_ORG_QUERY) return; // local-only feature: skipped where query addressing is off
    const c = await loggedIn(ROOT, 'owner@workdule.local');
    const res = await c.get('/?org=');
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/Sign in to Workdule/);
  });
});
