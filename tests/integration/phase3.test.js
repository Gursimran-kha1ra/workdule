// Phase 3 quick fixes: menu on smaller screens, schedule filters drawer, Acknowledge wording,
// address search (Canada first, list to pick), installable app files.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const request = require('supertest');
const { loggedIn, getApp } = require('../helpers/http');
const { TW } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const geocoder = require('../../src/adapters/geocoder');

let admin; let officer; let orgId; let site;

beforeAll(async () => {
  orgId = (await orgIds()).transworld;
  admin = await loggedIn(TW, 'admin@transworld.test');
  officer = await loggedIn(TW, 'officer@transworld.test');
  site = await owner('sites').where({ org_id: orgId, name: 'Cirque PNE Lot' }).first();
});
afterAll(async () => {
  geocoder.use({ name: 'off', async search() { return []; } });
  await owner('sites').where({ id: site.id }).update({ latitude: null, longitude: null });
  await owner.destroy();
});

describe('navigation', () => {
  it('every allowed tab is in the Menu panel as well as the wide bar', async () => {
    const page = await admin.get('/dashboard');
    expect(page.text).toContain('id="navPanel"');
    expect(page.text).toContain('data-bs-target="#navPanel"');
    for (const label of ['Dashboard', 'Schedule', 'Time clock', 'Open shifts', 'Payroll', 'Users', 'Messages']) {
      const inPanel = page.text.split('id="navPanel"')[1];
      expect(inPanel, label).toContain(`<span>${label}</span>`);
    }
  });

  it('officers never see Payroll in either menu', async () => {
    const page = await officer.get('/schedule');
    expect(page.text).not.toContain('Payroll');
  });

  it('schedule filters become a drawer with a Filters button on small screens', async () => {
    const page = await admin.get('/schedule?week=2026-12-07');
    expect(page.text).toContain('class="side offcanvas-lg offcanvas-start" id="schedFilters"');
    expect(page.text).toContain('data-bs-target="#schedFilters"');
  });
});

describe('Acknowledge wording', () => {
  it('the office grid says acknowledged, never "seen" or "confirmed"', async () => {
    const page = await admin.get('/schedule?week=2026-12-21');
    expect(page.text).not.toMatch(/guard (has not )?confirmed/);
    expect(page.text).toMatch(/guard (has not )?acknowledged/);
  });
});

describe('address search', () => {
  it('asks for Canadian results near existing sites and returns a list to pick from', async () => {
    await owner('sites').where({ id: site.id }).update({ latitude: 49.2827, longitude: -123.1207 });
    const calls = [];
    geocoder.use({ name: 'fake', async search(address, opts) { calls.push({ address, opts }); return [
      { lat: 49.27, lng: -123.11, label: '78 Pacific Boulevard, Vancouver, BC' },
      { lat: 49.1, lng: -122.8, label: '78 Pacific Avenue, Surrey, BC' },
    ]; } });
    const res = await admin.agent.post('/sites/geocode').set('Host', TW).set('x-csrf-token', await admin.token())
      .set('Accept', 'application/json').send({ address: '78 pacific' });
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(2);
    expect(calls[0].opts.countryCodes).toBe('ca');
    const { w, n, e, s } = calls[0].opts.box;
    expect(w).toBeLessThan(-123.1207); expect(e).toBeGreaterThan(-123.1207);
    expect(n).toBeGreaterThan(49.2827); expect(s).toBeLessThan(49.2827);
  });

  it('no match gives a helpful message', async () => {
    geocoder.use({ name: 'fake', async search() { return []; } });
    const res = await admin.agent.post('/sites/geocode').set('Host', TW).set('x-csrf-token', await admin.token())
      .set('Accept', 'application/json').send({ address: 'nowhere at all' });
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/Add the city/);
  });
});

describe('installable app', () => {
  it('serves the manifest, icons, service worker and offline page; pages link the manifest', async () => {
    const app = getApp();
    const man = await request(app).get('/manifest.webmanifest');
    expect(man.status).toBe(200);
    const json = JSON.parse(man.text);
    expect(json.display).toBe('standalone');
    expect(json.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    for (const p of ['/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/apple-touch-icon.png', '/offline.html']) {
      expect((await request(app).get(p)).status, p).toBe(200);
    }
    const sw = await request(app).get('/sw.js');
    expect(sw.status).toBe(200);
    expect(sw.headers['content-type']).toMatch(/javascript/);
    expect(sw.text).toContain("e.request.mode !== 'navigate'"); // never caches data
    const page = await admin.get('/dashboard');
    expect(page.text).toContain('<link rel="manifest" href="/manifest.webmanifest">');
  });
});
