// Layer 1 of isolation: which organization a request belongs to.
import { describe, it, expect, afterAll } from 'vitest';
const { Client } = require('../helpers/http');
const { TW, NS, ROOT } = require('../helpers/constants');
const { owner } = require('../helpers/db');
const { slugFromHost, clearOrgCache } = require('../../src/middleware/tenant');

afterAll(async () => {
  await owner('organizations').where({ slug: 'suspendedco' }).del();
  await owner.destroy();
});

describe('tenant resolution', () => {
  it('reads the subdomain; root and reserved names are not organizations', () => {
    expect(slugFromHost('transworld.localhost')).toBe('transworld');
    expect(slugFromHost('localhost')).toBe(null);
    expect(slugFromHost('www.localhost')).toBe(null);
    expect(slugFromHost('a.b.localhost')).toBe(null);
    expect(slugFromHost('transworld.evil.com')).toBe(null);
  });

  it('shows the right company on its login page', async () => {
    const tw = await new Client(TW).get('/login');
    expect(tw.status).toBe(200);
    expect(tw.text).toContain('Trans World Security');
    expect(tw.text).not.toContain('North Shore');
    const ns = await new Client(NS).get('/login');
    expect(ns.text).toContain('North Shore Patrol');
  });

  it('unknown company address -> 404', async () => {
    const res = await new Client('nosuchco.localhost').get('/login');
    expect(res.status).toBe(404);
    expect(res.text).toContain('No organization');
  });

  it('?org= works on localhost in dev and is remembered by a cookie', async () => {
    const c = new Client(ROOT);
    const first = await c.get('/login?org=transworld');
    expect(first.text).toContain('Trans World Security');
    const again = await c.get('/login');
    expect(again.text).toContain('Trans World Security');
    const cleared = await c.get('/?org=');
    expect(cleared.text).toContain('Your organization');
  });

  it('a suspended organization cannot be used', async () => {
    await owner('organizations').insert({ slug: 'suspendedco', name: 'Suspended Co', status: 'suspended' });
    clearOrgCache();
    const res = await new Client('suspendedco.localhost').get('/login');
    expect(res.status).toBe(403);
  });

  it('the organization finder sends you to the company address', async () => {
    const c = new Client(ROOT);
    const res = await c.post('/find', { slug: 'transworld' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^http:\/\/transworld\.localhost(:\d+)?\/login$/);
    const bad = await c.post('/find', { slug: 'nosuchco' });
    expect(bad.status).toBe(422);
  });
});
