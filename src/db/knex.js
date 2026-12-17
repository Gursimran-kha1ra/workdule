'use strict';
// Runtime database connection. It uses the restricted app role (DATABASE_URL), which is NOT the
// table owner and has no BYPASSRLS, so PostgreSQL row-level security applies to every query.
const { types } = require('pg');
const knex = require('knex');
const env = require('../config/env');

// Keep calendar dates and times as plain strings: a shift "belongs to the date it starts",
// and converting DATE to a JS Date shifts it by the server's timezone.
types.setTypeParser(1082, (v) => v); // date
types.setTypeParser(1700, (v) => (v === null ? null : Number(v))); // numeric
types.setTypeParser(20, (v) => Number(v)); // bigint (counts)

const db = knex({
  client: 'pg',
  connection: env.DATABASE_URL,
  pool: { min: 0, max: 10 },
});

module.exports = db;
