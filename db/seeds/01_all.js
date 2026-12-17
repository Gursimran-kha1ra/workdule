'use strict';
// npm run db:seed            -> wipes ALL data, then seeds Trans World + demo company + platform owner
// npm run db:seed:no-demo  -> without the fictional second company
const env = require('../../src/config/env');
const { seedTransWorld, seedDemoOrg, seedPlatformOwner, wipe } = require('../seed-data/seedOrg');

exports.seed = async (knex) => {
  if (env.isProd) throw new Error('Refusing to wipe and seed a production database.');
  const withDemo = process.env.SEED_DEMO !== 'false';
  const log = (m) => console.log(m);
  const pw = env.SEED_PASSWORD;

  await knex.transaction(async (trx) => {
    await wipe(trx);
    console.log('\nSeeding (logins below):');
    await seedTransWorld(trx, require('../seed-data/transworld'), { seedPassword: pw, log });
    if (withDemo) await seedDemoOrg(trx, require('../seed-data/northshore'), { seedPassword: pw, log });
    await seedPlatformOwner(trx, env.PLATFORM_OWNER_EMAIL, pw, log);
  });
  console.log(pw ? `\nAll demo logins use SEED_PASSWORD from .env.` : '\nWrite the passwords down - they are not stored anywhere else.');
  console.log(`Open http://transworld.${env.APP_DOMAIN}:${env.PORT}/login  (or http://localhost:${env.PORT}/?org=transworld)\n`);
};
