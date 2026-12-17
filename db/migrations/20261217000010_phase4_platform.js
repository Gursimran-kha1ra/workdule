'use strict';
// Phase 4: plans and module switches per company, and company-defined roles.
// - organizations.plan: 'pilot' becomes 'basic'; organizations.modules = { moduleKey: true|false }
//   (Noorix Labs' switches on top of the plan; switching off never deletes data)
// - org_roles: a company's changes to the built-in roles (added/removed permissions) and its own
//   custom roles (e.g. "HR"). Built-in roles without a row use the defaults in config/permissions.js.
// - users.role: any role key (built-in or custom 'c_...'); the old fixed list is dropped.
const { APP_ROLE, enableTenantRls } = require('../rls');

const OLD_ROLES = ['platform_owner', 'org_owner', 'org_admin', 'account_manager', 'scheduling_officer', 'payroll', 'supervisor', 'guard'];

exports.up = async (knex) => {
  await knex.schema.alterTable('organizations', (t) => {
    t.jsonb('modules').notNullable().defaultTo('{}');
  });
  await knex('organizations').where({ plan: 'pilot' }).update({ plan: 'basic' });
  await knex.raw("ALTER TABLE organizations ALTER COLUMN plan SET DEFAULT 'basic'");
  await knex.raw("ALTER TABLE organizations ADD CONSTRAINT organizations_modules_obj CHECK (jsonb_typeof(modules) = 'object')");

  await knex.schema.createTable('org_roles', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('org_id').notNullable().references('id').inTable('organizations');
    t.text('key').notNullable();
    t.text('label').notNullable();
    t.text('kind').notNullable(); // builtin (a company's changes to a default role) | custom
    t.specificType('added', 'text[]').notNullable().defaultTo('{}');
    t.specificType('removed', 'text[]').notNullable().defaultTo('{}');
    t.text('scope'); // all | own_sites (null = the default for the role)
    t.timestamps(true, true);
    t.unique(['org_id', 'key']);
    t.unique(['org_id', 'id']);
  });
  await knex.raw(`ALTER TABLE org_roles
    ADD CONSTRAINT org_roles_kind_chk CHECK (kind IN ('builtin','custom')),
    ADD CONSTRAINT org_roles_scope_chk CHECK (scope IS NULL OR scope IN ('all','own_sites')),
    ADD CONSTRAINT org_roles_key_fmt CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
    ADD CONSTRAINT org_roles_custom_prefix CHECK ((kind = 'custom') = (key LIKE 'c\\_%'))`);
  await enableTenantRls(knex, 'org_roles');
  const { rows } = await knex.raw('SELECT 1 FROM pg_roles WHERE rolname = ?', [APP_ROLE]);
  if (rows.length) await knex.raw('GRANT SELECT, INSERT, UPDATE, DELETE ON org_roles TO ??', [APP_ROLE]);

  await knex.raw('ALTER TABLE users DROP CONSTRAINT users_role_chk');
  await knex.raw("ALTER TABLE users ADD CONSTRAINT users_role_chk CHECK (role ~ '^[a-z][a-z0-9_]{1,40}$')");
};

exports.down = async (knex) => {
  // Users with a company-defined role lose it: they become guards (the role with the least access).
  await knex.raw('ALTER TABLE users DROP CONSTRAINT users_role_chk');
  await knex('users').whereNotIn('role', OLD_ROLES).update({ role: 'guard' });
  await knex.raw(`ALTER TABLE users ADD CONSTRAINT users_role_chk CHECK (role IN (${OLD_ROLES.map((r) => `'${r}'`).join(',')}))`);
  await knex.schema.dropTableIfExists('org_roles');
  await knex.raw('ALTER TABLE organizations DROP CONSTRAINT organizations_modules_obj');
  await knex.schema.alterTable('organizations', (t) => t.dropColumn('modules'));
  await knex('organizations').where({ plan: 'basic' }).update({ plan: 'pilot' });
  await knex.raw("ALTER TABLE organizations ALTER COLUMN plan SET DEFAULT 'pilot'");
};
