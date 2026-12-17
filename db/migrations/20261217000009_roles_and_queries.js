'use strict';
// Office roles split by job: Account manager and Payroll join Owner, Admin and Scheduler.
// - users.role: adds account_manager and payroll
// - requirements.position_id: the position a requirement is for, so the scheduler can create the
//   matching draft shifts in one click (optional; Workdule picks one by time of day if empty)
// - hours_queries: Payroll asks the scheduler to verify a shift's hours; the scheduler answers.
const { APP_ROLE, enableTenantRls } = require('../rls');

const ALL_ROLES = ['platform_owner', 'org_owner', 'org_admin', 'account_manager', 'scheduling_officer', 'payroll', 'supervisor', 'guard'];
const OLD_ROLES = ['platform_owner', 'org_owner', 'org_admin', 'scheduling_officer', 'supervisor', 'guard'];
const roleCheck = (roles) => `ALTER TABLE users ADD CONSTRAINT users_role_chk CHECK (role IN (${roles.map((r) => `'${r}'`).join(',')}))`;

exports.up = async (knex) => {
  await knex.raw('ALTER TABLE users DROP CONSTRAINT users_role_chk');
  await knex.raw(roleCheck(ALL_ROLES));

  await knex.schema.alterTable('requirements', (t) => {
    t.uuid('position_id');
    t.foreign(['org_id', 'position_id']).references(['org_id', 'id']).inTable('positions').onDelete('SET NULL');
  });

  await knex.schema.createTable('hours_queries', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').notNullable().references('id').inTable('organizations');
    t.uuid('shift_id').notNullable();
    t.text('note').notNullable(); // payroll's question
    t.uuid('created_by').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.text('answer'); // scheduler's reply
    t.uuid('resolved_by');
    t.timestamp('resolved_at', { useTz: true });
    t.unique(['org_id', 'id']);
    t.foreign(['org_id', 'shift_id']).references(['org_id', 'id']).inTable('shifts').onDelete('CASCADE');
    t.foreign(['org_id', 'created_by']).references(['org_id', 'id']).inTable('users');
    t.index(['org_id', 'resolved_at']);
  });
  await knex.raw('CREATE UNIQUE INDEX hours_queries_one_open ON hours_queries (org_id, shift_id) WHERE resolved_at IS NULL');
  await enableTenantRls(knex, 'hours_queries');
  const { rows } = await knex.raw('SELECT 1 FROM pg_roles WHERE rolname = ?', [APP_ROLE]);
  if (rows.length) await knex.raw('GRANT SELECT, INSERT, UPDATE, DELETE ON hours_queries TO ??', [APP_ROLE]);
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('hours_queries');
  await knex.schema.alterTable('requirements', (t) => { t.dropForeign(['org_id', 'position_id']); t.dropColumn('position_id'); });
  // The old schema has no Account manager or Payroll role: those users become Admins on rollback.
  await knex.raw('ALTER TABLE users DROP CONSTRAINT users_role_chk');
  await knex('users').whereIn('role', ['account_manager', 'payroll']).update({ role: 'org_admin' });
  await knex.raw(roleCheck(OLD_ROLES));
};
