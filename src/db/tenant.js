'use strict';
// Every tenant query runs inside a transaction that first sets app.org_id. The setting is
// transaction-local (set_config(..., true)), so it can never leak to the next request that
// reuses the same pooled connection. RLS policies compare each row's org_id to it.
const db = require('./knex');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function withOrg(orgId, fn) {
  if (!orgId || !UUID.test(orgId)) throw new Error('withOrg() needs a valid organization id');
  return db.transaction(async (trx) => {
    await trx.raw("select set_config('app.org_id', ?, true)", [orgId]);
    return fn(trx);
  });
}

/** Platform context: only rows with org_id IS NULL (platform staff, platform audit) are visible. */
async function withPlatform(fn) {
  return db.transaction(async (trx) => {
    await trx.raw("select set_config('app.platform', 'on', true)");
    return fn(trx);
  });
}

module.exports = { withOrg, withPlatform, isUuid: (v) => typeof v === 'string' && UUID.test(v) };
