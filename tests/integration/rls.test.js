// Layer 3 of isolation: PostgreSQL row-level security on the app role.
import { describe, it, expect, afterAll } from 'vitest';
const db = require('../../src/db/knex');
const { withOrg } = require('../../src/db/tenant');
const { owner, orgIds, sampleIds } = require('../helpers/db');

afterAll(() => owner.destroy());

describe('row-level security', () => {
  it('every table with org_id has RLS enabled AND forced', async () => {
    const { rows } = await owner.raw(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname AND col.column_name = 'org_id')`);
    expect(rows.length).toBeGreaterThan(8);
    const missing = rows.filter((r) => !r.relrowsecurity || !r.relforcerowsecurity).map((r) => r.relname);
    expect(missing, `tables without RLS: ${missing.join(', ')}`).toEqual([]);
  });

  it('the app role cannot bypass RLS and does not own the tables', async () => {
    const { rows } = await db.raw(`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`);
    expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    const own = await db.raw(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user`);
    expect(own.rows[0].n).toBe(0);
  });

  it('with no organization set, the app role sees no tenant rows at all', async () => {
    for (const t of ['guards', 'shifts', 'sites', 'users', 'clients']) {
      const n = await db(t).count({ n: '*' }).first();
      expect(Number(n.n), t).toBe(0);
    }
  });

  it('Trans World context cannot read North Shore rows, even when asking for them by id', async () => {
    const ids = await orgIds();
    const ns = await sampleIds(ids.northshore);
    const rows = await withOrg(ids.transworld, (t) => t('sites').where({ id: ns.sites }));
    expect(rows).toEqual([]);
    const all = await withOrg(ids.transworld, (t) => t('guards').where({ org_id: ids.northshore }));
    expect(all).toEqual([]);
  });

  it('Trans World context cannot write rows for North Shore', async () => {
    const ids = await orgIds();
    await expect(withOrg(ids.transworld, (t) => t('teams').insert({ org_id: ids.northshore, name: 'Injected' })))
      .rejects.toThrow(/row-level security/);
    const n = await withOrg(ids.transworld, (t) => t('guards').where({ org_id: ids.northshore }).update({ notes: 'x' }));
    expect(n).toBe(0);
  });

  it('composite foreign keys stop a Trans World shift pointing at a North Shore site', async () => {
    const ids = await orgIds();
    const ns = await sampleIds(ids.northshore);
    const tw = await sampleIds(ids.transworld);
    await expect(withOrg(ids.transworld, (t) => t('shifts').insert({
      org_id: ids.transworld, site_id: ns.sites, position_id: tw.positions, date: '2026-12-30', start_time: '06:00', end_time: '18:00',
    }))).rejects.toThrow(/foreign key/);
  });

  it('app.org_id does not leak between pooled requests', async () => {
    const ids = await orgIds();
    await withOrg(ids.transworld, (t) => t('guards').first());
    const { rows } = await db.raw(`SELECT current_setting('app.org_id', true) AS v`);
    expect(rows[0].v || '').toBe('');
  });
});
