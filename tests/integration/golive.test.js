// Go-live kit: works on a hosted database whose only user has no BYPASSRLS (Render).
// The app role in the test database has exactly those limits, so it stands in for Render's user.
import { describe, it, expect, afterAll } from 'vitest';
const db = require('../../src/db/knex');
const { withOrg } = require('../../src/db/tenant');
const { owner, orgIds } = require('../helpers/db');
const { rlsProblems } = require('../../src/db/safety');
const { setupOrganization, setupPlatformOwner, validate } = require('../../src/services/orgSetup');

afterAll(() => owner.destroy());

/** Runs fn in a transaction as the restricted app role and always rolls back. */
async function inRollback(fn) {
  let out;
  await db.transaction(async (trx) => { out = await fn(trx); throw new Error('rollback'); }).catch((e) => { if (e.message !== 'rollback') throw e; });
  return out;
}

const OPTS = { slug: 'golive-test', name: 'Go Live Test Security', timezone: 'America/Vancouver', adminEmail: 'Boss@GoLive.test', adminName: 'Boss' };

describe('start-up row-level security check', () => {
  it('passes for the app role (no BYPASSRLS, every company table forced)', async () => {
    const r = await rlsProblems(db);
    expect(r.problems).toEqual([]);
  });

  it('fails for a role that bypasses row-level security', async () => {
    const r = await rlsProblems(owner);
    expect(r.problems.join(' ')).toMatch(/BYPASSRLS|superuser/);
  });

  it('fails when a company table stops forcing row-level security', async () => {
    await owner.transaction(async (trx) => {
      await trx.raw('ALTER TABLE sites NO FORCE ROW LEVEL SECURITY');
      const r = await rlsProblems(trx);
      expect(r.problems).toContain('table sites does not FORCE row-level security');
      throw new Error('rollback');
    }).catch((e) => { if (e.message !== 'rollback') throw e; });
  });
});

describe('production setup (without BYPASSRLS)', () => {
  it('creates the company, default positions, and an owner login with a strong password', async () => {
    const r = await inRollback(async (trx) => {
      const res = await setupOrganization(trx, { ...OPTS, template: require('../../db/seed-data/transworld') });
      await trx.raw("select set_config('app.org_id', ?, true)", [res.org.id]);
      const counts = {
        positions: Number((await trx('positions').count({ n: '*' }).first()).n),
        sites: Number((await trx('sites').count({ n: '*' }).first()).n),
        shifts: Number((await trx('shifts').count({ n: '*' }).first()).n),
        guards: Number((await trx('guards').count({ n: '*' }).first()).n),
        users: await trx('users').select('email', 'role'),
      };
      return { res, counts };
    });
    expect(r.res.org.slug).toBe('golive-test');
    expect(r.res.admin.email).toBe('boss@golive.test');
    expect(r.res.admin.password).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(r.counts.positions).toBeGreaterThan(3);
    expect(r.counts.sites).toBe(2); // template sites, no shifts, no demo guards or users
    expect(r.counts.shifts).toBe(0);
    expect(r.counts.guards).toBe(0);
    expect(r.counts.users).toEqual([{ email: 'boss@golive.test', role: 'org_owner' }]);
  });

  it('refuses an address that already exists and changes nothing', async () => {
    await expect(inRollback((trx) => setupOrganization(trx, { ...OPTS, slug: 'transworld' })))
      .rejects.toThrow(/already exists/);
  });

  it('explains bad input in plain words', () => {
    const p = validate({ slug: 'Bad Slug', name: '', timezone: 'Mars/Base', adminEmail: 'nope', adminName: '' });
    expect(p.length).toBe(5);
    expect(validate({ ...OPTS, slug: 'admin' })[0]).toMatch(/slug/);
  });

  it('creates the platform owner only once', async () => {
    const r = await inRollback(async (trx) => [
      await setupPlatformOwner(trx, { email: 'ops@golive.test' }),
      await setupPlatformOwner(trx, { email: 'ops@golive.test' }),
    ]);
    expect(r[0].existed).toBe(false);
    expect(r[0].password).toHaveLength(16);
    expect(r[1]).toMatchObject({ existed: true, password: null });
  });
});

describe('platform counts (without BYPASSRLS)', () => {
  it('counts every company correctly and leaves the caller\'s organization setting unchanged', async () => {
    const ids = await orgIds();
    const expected = Number((await owner('guards').where({ org_id: ids.transworld, status: 'active' }).count({ n: '*' }).first()).n);
    const { stats, after } = await withOrg(ids.northshore, async (t) => ({
      stats: (await t.raw('SELECT * FROM platform_org_stats()')).rows,
      after: (await t.raw('SELECT current_org_id() AS id')).rows[0].id,
    }));
    expect(stats.find((s) => s.org_id === ids.transworld).guards).toBe(expected);
    expect(stats.length).toBe(Object.keys(ids).length);
    expect(after).toBe(ids.northshore);
  });
});
