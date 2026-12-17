'use strict';
// Phase 2: guard features (confirm shifts, open-shift requests, availability, clock in/out with a
// site geofence) and the login switches (emailed login codes, invite links).
const { APP_ROLE, enableTenantRls } = require('../rls');

const orgFk = (t, col, table, onDelete = 'RESTRICT') =>
  t.foreign(['org_id', col]).references(['org_id', 'id']).inTable(table).onDelete(onDelete);

const TENANT = ['open_shift_requests', 'availability'];
const MIXED = ['login_codes'];

exports.up = async (knex) => {
  // Site location and clock-in radius.
  await knex.schema.alterTable('sites', (t) => {
    t.decimal('latitude', 9, 6);
    t.decimal('longitude', 9, 6);
    t.integer('geofence_radius_m').notNullable().defaultTo(50);
    t.text('location_source'); // geocoded | device | manual
  });
  await knex.raw(`ALTER TABLE sites
    ADD CONSTRAINT sites_radius_chk CHECK (geofence_radius_m BETWEEN 10 AND 50),
    ADD CONSTRAINT sites_lat_chk CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
    ADD CONSTRAINT sites_lng_chk CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
    ADD CONSTRAINT sites_latlng_pair_chk CHECK ((latitude IS NULL) = (longitude IS NULL))`);

  // Guard confirmed they have seen the shift (reset when the shift changes).
  await knex.schema.alterTable('shifts', (t) => {
    t.timestamp('acknowledged_at', { useTz: true });
  });

  // Time clock. clock_in / clock_out (Phase 0) are the times that PAY once approved.
  // recorded_* are what the phone sent, never edited.
  await knex.schema.alterTable('time_entries', (t) => {
    t.timestamp('recorded_in_at', { useTz: true });
    t.timestamp('recorded_out_at', { useTz: true });
    t.decimal('in_lat', 9, 6); t.decimal('in_lng', 9, 6); t.integer('in_accuracy_m'); t.integer('in_distance_m');
    t.decimal('out_lat', 9, 6); t.decimal('out_lng', 9, 6); t.integer('out_accuracy_m'); t.integer('out_distance_m');
    t.specificType('flags', 'text[]').notNullable().defaultTo('{}'); // late, early_leave, outside_radius, no_site_location, exception, manual
    t.text('exception_reason');
    t.text('status').notNullable().defaultTo('open'); // open (clocked in) | submitted (clocked out) | pending (needs approval) | approved | rejected
    t.uuid('adjusted_by');
    t.text('adjusted_reason');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE time_entries ADD CONSTRAINT time_entries_status_chk
    CHECK (status IN ('open','submitted','pending','approved','rejected'))`);
  // Phase 0 rows (agreed sign-out times) were already approved.
  await knex.raw(`UPDATE time_entries SET status = 'approved' WHERE approved_at IS NOT NULL`);

  await knex.schema.createTable('open_shift_requests', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').notNullable().references('id').inTable('organizations');
    t.uuid('shift_id').notNullable();
    t.uuid('guard_id').notNullable();
    t.text('status').notNullable().defaultTo('pending'); // pending | approved | declined | withdrawn | closed
    t.text('note');
    t.uuid('decided_by');
    t.timestamp('decided_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['org_id', 'id']);
    t.unique(['org_id', 'shift_id', 'guard_id']);
    orgFk(t, 'shift_id', 'shifts', 'CASCADE');
    orgFk(t, 'guard_id', 'guards', 'CASCADE');
  });
  await knex.raw(`ALTER TABLE open_shift_requests ADD CONSTRAINT osr_status_chk
    CHECK (status IN ('pending','approved','declined','withdrawn','closed'))`);

  // Unavailable times: a single date, or every week on a weekday. No times = the whole day.
  await knex.schema.createTable('availability', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').notNullable().references('id').inTable('organizations');
    t.uuid('guard_id').notNullable();
    t.date('date');
    t.integer('weekday'); // 1 = Monday .. 7 = Sunday
    t.time('start_time');
    t.time('end_time');
    t.text('reason');
    t.uuid('created_by');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['org_id', 'id']);
    orgFk(t, 'guard_id', 'guards', 'CASCADE');
    t.index(['org_id', 'guard_id']);
  });
  await knex.raw(`ALTER TABLE availability
    ADD CONSTRAINT availability_when_chk CHECK ((date IS NULL) <> (weekday IS NULL)),
    ADD CONSTRAINT availability_weekday_chk CHECK (weekday IS NULL OR weekday BETWEEN 1 AND 7),
    ADD CONSTRAINT availability_times_chk CHECK ((start_time IS NULL) = (end_time IS NULL))`);

  // Emailed login codes (switch: EMAIL_LOGIN_CODE). Only the hash is stored.
  await knex.schema.createTable('login_codes', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').nullable().references('id').inTable('organizations');
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.text('code_hash').notNullable();
    t.integer('attempts').notNullable().defaultTo(0);
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('used_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['user_id', 'created_at']);
  });

  // Invite links (switch: USER_INVITES) reuse password_resets with a purpose.
  await knex.schema.alterTable('password_resets', (t) => {
    t.text('purpose').notNullable().defaultTo('reset'); // reset | invite
  });
  await knex.schema.alterTable('users', (t) => {
    t.timestamp('email_verified_at', { useTz: true });
    t.timestamp('invited_at', { useTz: true });
  });

  for (const table of TENANT) await enableTenantRls(knex, table);
  for (const table of MIXED) await enableTenantRls(knex, table, { platformRows: true });

  const { rows } = await knex.raw('SELECT 1 FROM pg_roles WHERE rolname = ?', [APP_ROLE]);
  if (rows.length) {
    await knex.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${[...TENANT, ...MIXED].join(', ')} TO ??`, [APP_ROLE]);
  }
};

exports.down = async (knex) => {
  for (const t of ['login_codes', 'availability', 'open_shift_requests']) await knex.schema.dropTableIfExists(t);
  await knex.schema.alterTable('users', (t) => t.dropColumns('email_verified_at', 'invited_at'));
  await knex.schema.alterTable('password_resets', (t) => t.dropColumn('purpose'));
  await knex.raw('ALTER TABLE time_entries DROP CONSTRAINT IF EXISTS time_entries_status_chk');
  await knex.schema.alterTable('time_entries', (t) => t.dropColumns('recorded_in_at', 'recorded_out_at', 'in_lat', 'in_lng', 'in_accuracy_m',
    'in_distance_m', 'out_lat', 'out_lng', 'out_accuracy_m', 'out_distance_m', 'flags', 'exception_reason', 'status', 'adjusted_by', 'adjusted_reason', 'updated_at'));
  await knex.schema.alterTable('shifts', (t) => t.dropColumn('acknowledged_at'));
  await knex.raw(`ALTER TABLE sites DROP CONSTRAINT IF EXISTS sites_radius_chk, DROP CONSTRAINT IF EXISTS sites_lat_chk,
    DROP CONSTRAINT IF EXISTS sites_lng_chk, DROP CONSTRAINT IF EXISTS sites_latlng_pair_chk`);
  await knex.schema.alterTable('sites', (t) => t.dropColumns('latitude', 'longitude', 'geofence_radius_m', 'location_source'));
};
