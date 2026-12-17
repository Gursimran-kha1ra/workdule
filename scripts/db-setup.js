'use strict';
// One-time local setup: creates the two database roles and the dev + test databases.
//   npm run db:setup
// Needs ADMIN_DATABASE_URL in .env (the "postgres" superuser you chose when installing PostgreSQL).
// Safe to re-run: existing roles/databases are kept and passwords are re-synced from .env.
//
// Why two roles?
//   workdule_owner  owns the tables, runs migrations and seeds, has BYPASSRLS.
//   workdule_app    what the running app connects as: no ownership, no BYPASSRLS, so
//                   row-level security is always enforced on it.
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const { Client } = require('pg');

function need(name) {
  const v = process.env[name];
  if (!v) { console.error(`Missing ${name} in .env`); process.exit(1); }
  return new URL(v);
}

const admin = need('ADMIN_DATABASE_URL');
const app = need('DATABASE_URL');
const owner = need('OWNER_DATABASE_URL');
const testApp = need('TEST_DATABASE_URL');
const testOwner = need('TEST_OWNER_DATABASE_URL');

const dbName = (u) => decodeURIComponent(u.pathname.slice(1));
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

if (app.username !== testApp.username || owner.username !== testOwner.username) {
  console.error('Use the same role names for dev and test URLs.'); process.exit(1);
}
if (app.username === owner.username) {
  console.error('DATABASE_URL and OWNER_DATABASE_URL must use different roles (see .env.example).'); process.exit(1);
}

async function connect(url) {
  const c = new Client({ connectionString: url.toString() });
  await c.connect();
  return c;
}

async function ensureRole(c, name, password, attrs) {
  const { rowCount } = await c.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name]);
  const verb = rowCount ? 'ALTER' : 'CREATE';
  await c.query(`${verb} ROLE ${ident(name)} WITH LOGIN ${attrs} PASSWORD ${lit(password)}`);
  console.log(`  role ${name}: ${rowCount ? 'updated' : 'created'}`);
}

async function ensureDb(c, name, ownerName) {
  const { rowCount } = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!rowCount) await c.query(`CREATE DATABASE ${ident(name)} OWNER ${ident(ownerName)} ENCODING 'UTF8'`);
  console.log(`  database ${name}: ${rowCount ? 'exists' : 'created'}`);
}

async function prepareDb(url, appRole, ownerRole) {
  const c = await connect(url);
  try {
    await c.query(`REVOKE ALL ON DATABASE ${ident(dbName(url))} FROM PUBLIC`);
    await c.query(`GRANT CONNECT ON DATABASE ${ident(dbName(url))} TO ${ident(appRole)}, ${ident(ownerRole)}`);
    await c.query(`ALTER SCHEMA public OWNER TO ${ident(ownerRole)}`);
    await c.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
    await c.query(`GRANT USAGE ON SCHEMA public TO ${ident(appRole)}`);
    // Tables and sequences created later by the owner (migrations) are usable by the app role.
    await c.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(ownerRole)} IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ident(appRole)}`);
    await c.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(ownerRole)} IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO ${ident(appRole)}`);
  } finally { await c.end(); }
}

(async () => {
  const c = await connect(admin);
  try {
    console.log('Roles');
    await ensureRole(c, owner.username, decodeURIComponent(owner.password), 'NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS');
    await ensureRole(c, app.username, decodeURIComponent(app.password), 'NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS');
    console.log('Databases');
    await ensureDb(c, dbName(owner), owner.username);
    await ensureDb(c, dbName(testOwner), owner.username);
  } finally { await c.end(); }

  for (const [label, url] of [['dev', admin], ['test', admin]]) {
    const u = new URL(url.toString());
    u.pathname = '/' + (label === 'dev' ? dbName(owner) : dbName(testOwner));
    await prepareDb(u, app.username, owner.username);
  }
  console.log('\nDone. Next: npm run db:migrate && npm run db:seed');
})().catch((e) => {
  console.error('\nDatabase setup failed:', e.message);
  if (/password authentication failed/i.test(e.message)) {
    console.error('Check the postgres password in ADMIN_DATABASE_URL.');
  }
  if (/ECONNREFUSED/.test(e.message)) {
    console.error('PostgreSQL is not running or not on that port. On Windows: Services -> postgresql-x64-16 -> Start.');
  }
  process.exit(1);
});
