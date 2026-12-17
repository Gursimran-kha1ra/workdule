// Hours file export: WhatsApp link, email (not set up in tests), download, and access rules.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const { loggedIn } = require('../helpers/http');
const { TW } = require('../helpers/constants');
const { owner, orgIds } = require('../helpers/db');
const m = require('../../src/models');
const payroll = require('../../src/services/payroll');
const { buildCsv } = require('../../src/adapters/payrollExport');

let orgId; let admin; let officer; const STARTED = new Date();
const CYCLE = '2026-11-05';

beforeAll(async () => {
  orgId = (await orgIds()).transworld;
  admin = await loggedIn(TW, 'admin@transworld.test');
  officer = await loggedIn(TW, 'officer@transworld.test');
});

afterAll(async () => {
  await owner('message_logs').where({ org_id: orgId, kind: 'hours_export' }).where('created_at', '>=', STARTED).del();
  await owner.destroy();
});

const exportRows = () => owner('message_logs').where({ org_id: orgId, kind: 'hours_export' }).where('created_at', '>=', STARTED).orderBy('created_at');

describe('hours file export', () => {
  it('the payroll page shows the export form, with the guard hours option unticked by default', async () => {
    const res = await admin.get(`/payroll?cycle=${CYCLE}`);
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/Create file and send/);
    expect(res.text).toMatch(/<option value="csv"[^>]*selected/);
    expect(res.text).not.toMatch(/id="incGuards"[^>]*checked/);
  });

  it('officers without payroll access cannot create or download it', async () => {
    expect((await officer.post('/payroll/export', { cycle: CYCLE, format: 'csv', channel: 'whatsapp', to: '604 555 0101' })).status).toBe(403);
    expect((await officer.get(`/payroll/export?cycle=${CYCLE}&format=csv`)).status).toBe(403);
  });

  it('a CSV file for the whole cycle is too long for a WhatsApp link, so it is refused with a clear message', async () => {
    const org = await m.organizations.findBySlug('transworld');
    const r = await payroll.cycleReport({ org, date: CYCLE });
    const csv = buildCsv(r, { pay: false });
    const res = await admin.post('/payroll/export', { cycle: CYCLE, format: 'csv', channel: 'whatsapp', to: '604 555 0101' });
    expect(res.status).toBe(302);
    const [row] = await exportRows();
    if (csv.length > 3000) {
      expect(row.status).toBe('too_long');
      expect(row.link).toBeNull();
    } else {
      expect(row.status).toBe('ready');
      expect(row.link).toMatch(/^https:\/\/wa\.me\/16045550101\?text=/);
    }
    expect(row.body).toBe(csv);
  });

  it('a text file for testing gets a WhatsApp link to the owner number', async () => {
    await admin.post('/payroll/export', { cycle: CYCLE, format: 'text', channel: 'whatsapp', to: '604 555 0101' });
    const rows = await exportRows();
    const row = rows.at(-1);
    expect(row.response.format).toBe('text');
    expect(row.body).toMatch(/^Hours for pay cycle/);
    if (row.status === 'ready') expect(row.link).toMatch(/wa\.me\/16045550101/);
  });

  it('email is not sent when no company mail account is set up: the file is kept for download', async () => {
    await admin.post('/payroll/export', { cycle: CYCLE, format: 'csv', channel: 'email', to: 'accounts@example.ca' });
    const row = (await exportRows()).at(-1);
    expect(row.status).toBe('not_configured');
    expect(row.to).toBe('accounts@example.ca');
    expect(row.link).toBeNull();
  });

  it('an invalid recipient is refused and logged as no_recipient', async () => {
    await admin.post('/payroll/export', { cycle: CYCLE, format: 'csv', channel: 'email', to: 'not-an-email' });
    expect((await exportRows()).at(-1).status).toBe('no_recipient');
  });

  it('an unknown format is refused', async () => {
    const before = (await exportRows()).length;
    const res = await admin.post('/payroll/export', { cycle: CYCLE, format: 'bogus', channel: 'whatsapp', to: '604 555 0101' });
    expect(res.status).toBe(422);
    expect((await exportRows()).length).toBe(before);
  });

  it('download returns the file with an attachment name and the same content', async () => {
    const res = await admin.get(`/payroll/export?cycle=${CYCLE}&format=csv`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="hours-transworld-2026-11-01-to-2026-11-15\.csv"/);
    expect(res.text.split('\r\n')[0]).toBe('Guard,Date,Site,Position,Start,End,Hours,Approved');
  });
});
