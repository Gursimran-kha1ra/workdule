'use strict';
// Clients, sites, positions, teams, guards and guard pay-rate history.

const base = (t, knex) => {
  t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
  t.uuid('org_id').notNullable().references('id').inTable('organizations').onDelete('RESTRICT');
  t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  t.unique(['org_id', 'id']);
};

/** Composite FK: (org_id, col) -> table(org_id, id). Blocks cross-company references. */
const orgFk = (t, col, table, onDelete = 'RESTRICT') =>
  t.foreign(['org_id', col]).references(['org_id', 'id']).inTable(table).onDelete(onDelete);

exports.up = async (knex) => {
  await knex.schema.createTable('clients', (t) => {
    base(t, knex);
    t.text('name').notNullable();
    t.text('contact_name');
    t.text('phone');
    t.text('email');
    t.text('billing_notes');
    t.boolean('active').notNullable().defaultTo(true);
  });
  await knex.raw('CREATE UNIQUE INDEX clients_org_name_uq ON clients (org_id, lower(name))');

  await knex.schema.createTable('sites', (t) => {
    base(t, knex);
    t.uuid('client_id').notNullable();
    t.text('name').notNullable();
    t.text('address');
    t.decimal('pay_rate', 8, 2);
    t.decimal('bill_rate', 8, 2);
    t.text('post_orders');
    t.boolean('active').notNullable().defaultTo(true);
    orgFk(t, 'client_id', 'clients');
  });
  await knex.raw(`CREATE UNIQUE INDEX sites_org_name_uq ON sites (org_id, lower(name));
    ALTER TABLE sites ADD CONSTRAINT sites_rates_chk CHECK ((pay_rate IS NULL OR pay_rate >= 0) AND (bill_rate IS NULL OR bill_rate >= 0));`);

  await knex.schema.createTable('positions', (t) => {
    base(t, knex);
    t.text('code').notNullable();
    t.text('name').notNullable();
    t.text('color').notNullable().defaultTo('#2563eb');
    t.text('group_name');
    t.boolean('counts_for_coverage').notNullable().defaultTo(true);
    t.integer('sort').notNullable().defaultTo(100);
    t.boolean('active').notNullable().defaultTo(true);
    t.unique(['org_id', 'code']);
  });
  await knex.raw(`ALTER TABLE positions ADD CONSTRAINT positions_color_hex CHECK (color ~ '^#[0-9a-fA-F]{6}$')`);

  await knex.schema.createTable('teams', (t) => {
    base(t, knex);
    t.text('name').notNullable();
    t.integer('sort').notNullable().defaultTo(100);
  });
  await knex.raw('CREATE UNIQUE INDEX teams_org_name_uq ON teams (org_id, lower(name))');

  await knex.schema.createTable('guards', (t) => {
    base(t, knex);
    t.text('name').notNullable();
    t.text('phone');
    t.text('email');
    t.text('employee_no');
    t.uuid('team_id');
    t.text('status').notNullable().defaultTo('active');
    t.text('licence_no');
    t.date('licence_expiry');
    t.text('notes');
    orgFk(t, 'team_id', 'teams');
  });
  await knex.raw(`CREATE UNIQUE INDEX guards_org_name_uq ON guards (org_id, lower(name));
    CREATE UNIQUE INDEX guards_org_empno_uq ON guards (org_id, employee_no) WHERE employee_no IS NOT NULL;
    ALTER TABLE guards ADD CONSTRAINT guards_status_chk CHECK (status IN ('active','inactive'));`);

  await knex.schema.createTable('guard_pay_rates', (t) => {
    base(t, knex);
    t.uuid('guard_id').notNullable();
    t.decimal('rate', 8, 2).notNullable();
    t.date('effective_from').notNullable();
    t.unique(['org_id', 'guard_id', 'effective_from']);
    orgFk(t, 'guard_id', 'guards', 'CASCADE');
  });

  // users.guard_id -> guards, scoped to the same organization
  await knex.schema.alterTable('users', (t) => orgFk(t, 'guard_id', 'guards'));
};

exports.down = async (knex) => {
  await knex.schema.alterTable('users', (t) => t.dropForeign(['org_id', 'guard_id']));
  for (const t of ['guard_pay_rates', 'guards', 'teams', 'positions', 'sites', 'clients']) {
    await knex.schema.dropTableIfExists(t);
  }
};
