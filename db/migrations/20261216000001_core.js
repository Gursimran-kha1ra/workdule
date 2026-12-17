'use strict';
// Organizations, users, password resets, audit log and the session table.
// Every tenant table gets UNIQUE (org_id, id) so child tables can use composite foreign keys:
// a row in one company can then never point at another company's row, even by a bug.

const ts = (t, knex) => {
  t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
};

exports.up = async (knex) => {
  await knex.schema.createTable('organizations', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.text('slug').notNullable().unique();
    t.text('name').notNullable();
    t.text('brand_color').notNullable().defaultTo('#1f3864');
    t.text('timezone').notNullable().defaultTo('America/Vancouver');
    t.text('pay_cycle').notNullable().defaultTo('semi_monthly');
    t.text('payroll_mode').notNullable().defaultTo('message_owner');
    t.text('status').notNullable().defaultTo('active');
    t.text('plan').notNullable().defaultTo('pilot');
    t.jsonb('settings').notNullable().defaultTo('{}');
    ts(t, knex);
  });
  await knex.raw(`
    ALTER TABLE organizations
      ADD CONSTRAINT organizations_slug_format CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
      ADD CONSTRAINT organizations_brand_hex CHECK (brand_color ~ '^#[0-9a-fA-F]{6}$'),
      ADD CONSTRAINT organizations_status_chk CHECK (status IN ('active','suspended')),
      ADD CONSTRAINT organizations_pay_cycle_chk CHECK (pay_cycle IN ('weekly','biweekly','semi_monthly','monthly')),
      ADD CONSTRAINT organizations_payroll_mode_chk CHECK (payroll_mode IN ('message_owner','export_file','integration'))`);

  await knex.schema.createTable('users', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').nullable().references('id').inTable('organizations').onDelete('RESTRICT');
    t.text('email').notNullable();
    t.text('name').notNullable();
    t.text('role').notNullable();
    t.uuid('guard_id').nullable(); // FK added once guards exists
    t.text('password_hash').notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    t.integer('failed_logins').notNullable().defaultTo(0);
    t.timestamp('locked_until', { useTz: true });
    t.timestamp('last_login_at', { useTz: true });
    ts(t, knex);
    t.unique(['org_id', 'id']);
  });
  await knex.raw(`
    ALTER TABLE users ADD CONSTRAINT users_role_chk CHECK (
      role IN ('platform_owner','org_owner','org_admin','scheduling_officer','supervisor','guard')),
    ADD CONSTRAINT users_platform_role_chk CHECK ((org_id IS NULL) = (role = 'platform_owner'));
    CREATE UNIQUE INDEX users_org_email_uq ON users (org_id, lower(email)) WHERE org_id IS NOT NULL;
    CREATE UNIQUE INDEX users_platform_email_uq ON users (lower(email)) WHERE org_id IS NULL;`);

  await knex.schema.createTable('password_resets', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').nullable().references('id').inTable('organizations');
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.text('token_hash').notNullable().unique();
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('used_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('audit_log', (t) => {
    t.bigIncrements('id');
    t.uuid('org_id').nullable().references('id').inTable('organizations');
    t.uuid('user_id').nullable();
    t.text('action').notNullable();
    t.text('entity');
    t.text('entity_id');
    t.jsonb('meta').notNullable().defaultTo('{}');
    t.text('ip');
    t.timestamp('at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['org_id', 'at']);
  });

  // connect-pg-simple's table (created here so the app role never needs CREATE rights).
  await knex.raw(`
    CREATE TABLE "session" ("sid" varchar NOT NULL PRIMARY KEY, "sess" json NOT NULL, "expire" timestamp(6) NOT NULL);
    CREATE INDEX "IDX_session_expire" ON "session" ("expire");`);
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('session');
  await knex.schema.dropTableIfExists('audit_log');
  await knex.schema.dropTableIfExists('password_resets');
  await knex.schema.dropTableIfExists('users');
  await knex.schema.dropTableIfExists('organizations');
};
