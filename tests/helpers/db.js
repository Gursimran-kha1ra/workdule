// Direct database handles for tests: `owner` bypasses RLS (to look up ids); `app` is the real app role.
const knexLib = require('knex');
const env = require('../../src/config/env');

const owner = knexLib({ client: 'pg', connection: env.OWNER_DATABASE_URL, pool: { min: 0, max: 2 } });

async function orgIds() {
  const rows = await owner('organizations').select('id', 'slug');
  return Object.fromEntries(rows.map((r) => [r.slug, r.id]));
}

/** One id of every tenant table per org, for trying to read across companies. */
async function sampleIds(orgId) {
  const one = async (table) => (await owner(table).where({ org_id: orgId }).first('id'))?.id;
  return {
    clients: await one('clients'), sites: await one('sites'), positions: await one('positions'),
    teams: await one('teams'), guards: await one('guards'), users: await one('users'), shifts: await one('shifts'),
    requirements: await one('requirements'), messages: await one('message_logs'),
    taskId: await one('shift_tasks'), rateId: await one('guard_pay_rates'),
    open_shift_requests: await one('open_shift_requests'), availability: await one('availability'),
    hours_queries: await one('hours_queries'),
    org_roles: (await owner('org_roles').where({ org_id: orgId, kind: 'custom' }).first('key'))?.key,
  };
}

module.exports = { owner, orgIds, sampleIds };
