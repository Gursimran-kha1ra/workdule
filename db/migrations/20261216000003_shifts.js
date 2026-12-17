'use strict';
// Shifts and actual (signed-in / signed-out) times.
// A shift is stored as local date + local start/end time in the org's timezone: it belongs to
// the date (and pay cycle) it starts on, and an end at or before the start means the next day.

const orgFk = (t, col, table, onDelete = 'RESTRICT') =>
  t.foreign(['org_id', col]).references(['org_id', 'id']).inTable(table).onDelete(onDelete);

exports.up = async (knex) => {
  await knex.schema.createTable('shifts', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').notNullable().references('id').inTable('organizations');
    t.uuid('site_id').notNullable();
    t.uuid('position_id').notNullable();
    t.uuid('team_id');
    t.uuid('guard_id'); // null = open shift
    t.date('date').notNullable();
    t.time('start_time').notNullable();
    t.time('end_time').notNullable();
    t.integer('break_min').notNullable().defaultTo(0);
    t.text('description');
    t.text('notes');
    t.text('status').notNullable().defaultTo('draft');
    t.decimal('rate_override', 8, 2);
    t.decimal('pay_rate_snapshot', 8, 2);
    t.decimal('bill_rate_snapshot', 8, 2);
    t.timestamp('published_at', { useTz: true });
    t.text('label_original'); // roster label as imported, e.g. "Gate 1 - Night"
    t.text('source'); // e.g. "import:Master_Roster_Nov2026.xlsx"
    t.uuid('created_by');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['org_id', 'id']);
    orgFk(t, 'site_id', 'sites');
    orgFk(t, 'position_id', 'positions');
    orgFk(t, 'team_id', 'teams');
    orgFk(t, 'guard_id', 'guards');
    t.index(['org_id', 'date']);
    t.index(['org_id', 'guard_id', 'date']);
  });
  await knex.raw(`ALTER TABLE shifts
    ADD CONSTRAINT shifts_status_chk CHECK (status IN ('draft','published','cancelled')),
    ADD CONSTRAINT shifts_break_chk CHECK (break_min >= 0 AND break_min < 720)`);

  await knex.schema.createTable('time_entries', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').notNullable().references('id').inTable('organizations');
    t.uuid('shift_id').notNullable();
    t.uuid('guard_id').notNullable();
    t.timestamp('clock_in', { useTz: true }); // null = scheduled start counts
    t.timestamp('clock_out', { useTz: true }); // null = scheduled end counts
    t.boolean('no_show').notNullable().defaultTo(false);
    t.text('source').notNullable().defaultTo('manual');
    t.text('note');
    t.uuid('approved_by');
    t.timestamp('approved_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['org_id', 'id']);
    t.unique(['org_id', 'shift_id']);
    orgFk(t, 'shift_id', 'shifts', 'CASCADE');
    orgFk(t, 'guard_id', 'guards');
  });
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('time_entries');
  await knex.schema.dropTableIfExists('shifts');
};
