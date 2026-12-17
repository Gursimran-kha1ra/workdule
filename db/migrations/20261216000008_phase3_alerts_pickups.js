'use strict';
// Phase 3: time clock alerts (missed clock-in) and "Take shift" for open shifts.
const { APP_ROLE, enableTenantRls } = require('../rls');

const orgFk = (t, col, table, onDelete = 'RESTRICT') =>
  t.foreign(['org_id', col]).references(['org_id', 'id']).inTable(table).onDelete(onDelete);

exports.up = async (knex) => {
  // One row per shift and alert kind, so each problem alerts once (also across several app instances).
  await knex.schema.createTable('shift_alerts', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').notNullable().references('id').inTable('organizations');
    t.uuid('shift_id').notNullable();
    t.text('kind').notNullable(); // missed_clock_in
    t.integer('push_sent').notNullable().defaultTo(0); // phones notified (0 while push is off)
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['org_id', 'id']);
    t.unique(['org_id', 'shift_id', 'kind']);
    orgFk(t, 'shift_id', 'shifts', 'CASCADE');
    t.index(['org_id', 'created_at']);
  });
  await enableTenantRls(knex, 'shift_alerts');

  // Take shift: a guard takes an open shift directly; the office confirms, edits or unassigns.
  await knex.schema.alterTable('shifts', (t) => {
    t.timestamp('picked_up_at', { useTz: true });
    t.uuid('picked_up_by'); // user id of the guard
    t.text('pickup_status'); // to_confirm | confirmed
    t.specificType('pickup_warnings', 'text[]').notNullable().defaultTo('{}');
  });
  await knex.raw(`ALTER TABLE shifts ADD CONSTRAINT shifts_pickup_status_chk CHECK (pickup_status IS NULL OR pickup_status IN ('to_confirm','confirmed'))`);
  await knex.raw(`CREATE INDEX shifts_pickup_idx ON shifts (org_id, pickup_status) WHERE pickup_status IS NOT NULL`);

  const { rows } = await knex.raw('SELECT 1 FROM pg_roles WHERE rolname = ?', [APP_ROLE]);
  if (rows.length) await knex.raw('GRANT SELECT, INSERT, UPDATE, DELETE ON shift_alerts TO ??', [APP_ROLE]);
};

exports.down = async (knex) => {
  await knex.raw('DROP INDEX IF EXISTS shifts_pickup_idx');
  await knex.raw('ALTER TABLE shifts DROP CONSTRAINT IF EXISTS shifts_pickup_status_chk');
  await knex.schema.alterTable('shifts', (t) => {
    t.dropColumn('picked_up_at'); t.dropColumn('picked_up_by'); t.dropColumn('pickup_status'); t.dropColumn('pickup_warnings');
  });
  await knex.schema.dropTableIfExists('shift_alerts');
};
