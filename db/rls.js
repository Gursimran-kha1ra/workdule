'use strict';
// Shared by migrations. A new table with org_id must call enableTenantRls() in its migration;
// tests/integration/rls.test.js fails if any org_id table is missing RLS.
const APP_ROLE = process.env.DB_APP_ROLE || 'workdule_app';

const TENANT_TABLES = [
  'clients', 'sites', 'positions', 'teams', 'guards', 'guard_pay_rates', 'shifts', 'time_entries',
];
// Tables that also hold platform rows (org_id IS NULL).
const MIXED_TABLES = ['users', 'password_resets', 'audit_log'];

async function enableTenantRls(knex, table, { platformRows = false } = {}) {
  await knex.raw('ALTER TABLE ?? ENABLE ROW LEVEL SECURITY', [table]);
  await knex.raw('ALTER TABLE ?? FORCE ROW LEVEL SECURITY', [table]);
  await knex.raw('CREATE POLICY ?? ON ?? USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())',
    [`${table}_tenant`, table]);
  if (platformRows) {
    await knex.raw(`CREATE POLICY ?? ON ?? USING (org_id IS NULL AND is_platform_ctx())
      WITH CHECK (org_id IS NULL AND is_platform_ctx())`, [`${table}_platform`, table]);
  }
}

module.exports = { APP_ROLE, TENANT_TABLES, MIXED_TABLES, enableTenantRls };
