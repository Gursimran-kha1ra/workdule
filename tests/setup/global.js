// Rebuilds the TEST database once per run: all migrations down and up, then the same seed as dev
// (Trans World from the real rosters + the fictional North Shore company + platform owner).
process.env.NODE_ENV = 'test';
const { TEST_PASSWORD } = require('../helpers/constants');

module.exports = async function setup() {
  const env = require('../../src/config/env');
  if (!env.TEST_OWNER_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL and TEST_OWNER_DATABASE_URL in .env');
  const knex = require('knex')(require('../../knexfile').test);
  const { seedTransWorld, seedDemoOrg, seedPlatformOwner, wipe } = require('../../db/seed-data/seedOrg');
  try {
    await knex.migrate.rollback(undefined, true);
    await knex.migrate.latest();
    await knex.transaction(async (trx) => {
      await wipe(trx);
      await seedTransWorld(trx, require('../../db/seed-data/transworld'), { seedPassword: TEST_PASSWORD });
      await seedDemoOrg(trx, require('../../db/seed-data/northshore'), { seedPassword: TEST_PASSWORD });
      await seedPlatformOwner(trx, 'owner@workdule.local', TEST_PASSWORD);
    });
  } finally {
    await knex.destroy();
  }
};
