'use strict';
// Phase 1: shift history and side tabs, client requirements, supervisor sites, message log,
// two-step login columns. Every new table has org_id, a composite FK to its parent and forced RLS.
const { APP_ROLE, enableTenantRls } = require('../rls');

const base = (t, knex) => {
  t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
  t.uuid('org_id').notNullable().references('id').inTable('organizations');
  t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  t.unique(['org_id', 'id']);
};
const orgFk = (t, col, table, onDelete = 'RESTRICT') =>
  t.foreign(['org_id', col]).references(['org_id', 'id']).inTable(table).onDelete(onDelete);

const NEW_TABLES = ['shift_events', 'shift_notes', 'shift_tasks', 'requirements', 'site_supervisors', 'message_logs'];

exports.up = async (knex) => {
  // History tab + audit trail + "changes not yet announced to guards" queue.
  await knex.schema.createTable('shift_events', (t) => {
    base(t, knex);
    t.uuid('shift_id').notNullable(); // no FK: history outlives a deleted draft
    t.uuid('user_id');
    t.text('action').notNullable(); // created | updated | cancelled | deleted | published
    t.jsonb('before');
    t.jsonb('after');
    t.specificType('affected_guard_ids', 'uuid[]').notNullable().defaultTo('{}');
    t.boolean('announce').notNullable().defaultTo(false); // guards must be told at next publish
    t.timestamp('announced_at', { useTz: true });
    t.date('shift_date').notNullable();
    t.index(['org_id', 'shift_id']);
    t.index(['org_id', 'shift_date']);
  });

  await knex.schema.createTable('shift_notes', (t) => {
    base(t, knex);
    t.uuid('shift_id').notNullable();
    t.uuid('user_id');
    t.text('body').notNullable();
    orgFk(t, 'shift_id', 'shifts', 'CASCADE');
  });

  await knex.schema.createTable('shift_tasks', (t) => {
    base(t, knex);
    t.uuid('shift_id').notNullable();
    t.text('text').notNullable();
    t.boolean('done').notNullable().defaultTo(false);
    t.uuid('done_by');
    t.timestamp('done_at', { useTz: true });
    t.integer('sort').notNullable().defaultTo(100);
    orgFk(t, 'shift_id', 'shifts', 'CASCADE');
  });

  // What the client asked for: guards needed on site between start and end (end <= start = next day).
  await knex.schema.createTable('requirements', (t) => {
    base(t, knex);
    t.uuid('site_id').notNullable();
    t.date('date').notNullable();
    t.text('label');
    t.time('start_time').notNullable();
    t.time('end_time').notNullable();
    t.integer('guards_needed').notNullable().defaultTo(1);
    t.text('notes');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    orgFk(t, 'site_id', 'sites', 'CASCADE');
    t.index(['org_id', 'site_id', 'date']);
  });
  await knex.raw('ALTER TABLE requirements ADD CONSTRAINT requirements_needed_chk CHECK (guards_needed BETWEEN 1 AND 50)');

  // Supervisors edit shifts at these sites only.
  await knex.schema.createTable('site_supervisors', (t) => {
    base(t, knex);
    t.uuid('site_id').notNullable();
    t.uuid('user_id').notNullable();
    t.unique(['org_id', 'site_id', 'user_id']);
    orgFk(t, 'site_id', 'sites', 'CASCADE');
    orgFk(t, 'user_id', 'users', 'CASCADE');
  });

  // Every message to a guard, whichever channel sent it.
  await knex.schema.createTable('message_logs', (t) => {
    base(t, knex);
    t.uuid('guard_id');
    t.text('kind').notNullable(); // schedule_update | hours | ...
    t.text('channel').notNullable(); // walink | whatsapp | sms
    t.text('to');
    t.text('body').notNullable();
    t.text('status').notNullable(); // ready (link made, officer sends) | sent | failed | no_phone
    t.text('link');
    t.text('provider_id');
    t.jsonb('response');
    t.uuid('created_by');
    t.uuid('publish_batch');
    orgFk(t, 'guard_id', 'guards', 'SET NULL');
    t.index(['org_id', 'created_at']);
  });
  // SET NULL on a composite FK would null org_id too; restrict to the guard column (PG 15+).
  await knex.raw(`ALTER TABLE message_logs DROP CONSTRAINT message_logs_org_id_guard_id_foreign,
    ADD CONSTRAINT message_logs_org_id_guard_id_foreign FOREIGN KEY (org_id, guard_id)
    REFERENCES guards(org_id, id) ON DELETE SET NULL (guard_id)`);

  await knex.schema.alterTable('shifts', (t) => {
    t.uuid('updated_by');
  });

  // Two-step login. The secret is AES-256-GCM encrypted with ENCRYPTION_KEY; recovery codes are hashed.
  await knex.schema.alterTable('users', (t) => {
    t.text('mfa_secret_enc');
    t.timestamp('mfa_enabled_at', { useTz: true });
    t.bigInteger('mfa_last_step');
    t.specificType('mfa_recovery_hashes', 'text[]');
  });

  for (const table of NEW_TABLES) await enableTenantRls(knex, table);

  const { rows } = await knex.raw('SELECT 1 FROM pg_roles WHERE rolname = ?', [APP_ROLE]);
  if (rows.length) {
    await knex.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${NEW_TABLES.join(', ')} TO ??`, [APP_ROLE]);
  }
};

exports.down = async (knex) => {
  for (const t of NEW_TABLES.slice().reverse()) await knex.schema.dropTableIfExists(t);
  await knex.schema.alterTable('users', (t) => {
    t.dropColumns('mfa_secret_enc', 'mfa_enabled_at', 'mfa_last_step', 'mfa_recovery_hashes');
  });
  await knex.schema.alterTable('shifts', (t) => t.dropColumn('updated_by'));
};
