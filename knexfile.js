'use strict';
// Migrations and seeds run as the OWNER role (it owns the tables and has BYPASSRLS).
// The running app uses DATABASE_URL (the restricted app role) - see src/db/knex.js.
const env = require('./src/config/env');
const { types } = require('pg');

types.setTypeParser(1082, (v) => v);
types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
types.setTypeParser(20, (v) => Number(v));

const base = {
  client: 'pg',
  connection: env.OWNER_DATABASE_URL,
  migrations: { directory: './db/migrations', tableName: 'knex_migrations' },
  seeds: { directory: './db/seeds' },
  pool: { min: 0, max: 4 },
};

module.exports = { development: base, test: base, production: base };
