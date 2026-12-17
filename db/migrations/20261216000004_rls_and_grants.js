'use strict';
// Row-level security: the database itself refuses to show or write another company's rows.
// FORCE makes the policies apply to the table owner too; only the BYPASSRLS owner role used for
// migrations and seeds skips them. The app role must never be given BYPASSRLS.
//
// RULE FOR EVERY FUTURE MIGRATION: a new table with org_id must call enableTenantRls().
// tests/integration/rls.test.js fails the build if one is missed.

const { APP_ROLE, TENANT_TABLES, MIXED_TABLES, enableTenantRls } = require('../rls');

exports.up = async (knex) => {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION current_org_id() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;
    CREATE OR REPLACE FUNCTION is_platform_ctx() RETURNS boolean LANGUAGE sql STABLE AS
      $$ SELECT coalesce(current_setting('app.platform', true), '') = 'on' $$;`);

  for (const t of TENANT_TABLES) await enableTenantRls(knex, t);
  for (const t of MIXED_TABLES) await enableTenantRls(knex, t, { platformRows: true });

  // Platform console sees counts only, never rows. SECURITY DEFINER runs as the owner role.
  await knex.raw(`
    CREATE OR REPLACE FUNCTION platform_org_stats()
    RETURNS TABLE (org_id uuid, guards bigint, users bigint, shifts_30d bigint)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT o.id,
        (SELECT count(*) FROM guards g WHERE g.org_id = o.id AND g.status = 'active'),
        (SELECT count(*) FROM users u WHERE u.org_id = o.id AND u.active),
        (SELECT count(*) FROM shifts s WHERE s.org_id = o.id AND s.date >= current_date - 30)
      FROM organizations o
    $$;
    REVOKE ALL ON FUNCTION platform_org_stats() FROM PUBLIC;`);

  // Grants for the app role (created by scripts/db-setup.js). Skipped if the role is missing,
  // e.g. on a hosted database where you create it yourself; db-setup re-runs these grants.
  const { rows } = await knex.raw('SELECT 1 FROM pg_roles WHERE rolname = ?', [APP_ROLE]);
  if (rows.length) {
    await knex.raw(`
      GRANT USAGE ON SCHEMA public TO ??;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ${[...TENANT_TABLES, ...MIXED_TABLES].join(', ')} TO ??;
      GRANT SELECT, INSERT, UPDATE ON organizations TO ??;
      GRANT SELECT, INSERT, UPDATE, DELETE ON "session" TO ??;
      GRANT USAGE ON SEQUENCE audit_log_id_seq TO ??;
      GRANT EXECUTE ON FUNCTION platform_org_stats(), current_org_id(), is_platform_ctx() TO ??;`,
    Array(6).fill(APP_ROLE));
  }
};

exports.down = async (knex) => {
  // Drop whatever policies actually exist (read from the catalog, not from a list that may drift).
  const { rows } = await knex.raw(`SELECT schemaname, tablename, policyname FROM pg_policies WHERE schemaname = 'public'`);
  for (const r of rows) await knex.raw('DROP POLICY IF EXISTS ?? ON ??', [r.policyname, r.tablename]);
  const tables = await knex.raw(`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity`);
  for (const t of tables.rows) await knex.raw('ALTER TABLE ?? NO FORCE ROW LEVEL SECURITY, DISABLE ROW LEVEL SECURITY', [t.relname]);
  await knex.raw('DROP FUNCTION IF EXISTS platform_org_stats(); DROP FUNCTION IF EXISTS is_platform_ctx(); DROP FUNCTION IF EXISTS current_org_id();');
};
