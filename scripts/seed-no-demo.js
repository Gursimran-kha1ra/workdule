'use strict';
// npm run db:seed:no-demo  -> same as db:seed, without the fictional second company.
process.env.SEED_DEMO = 'false';
const env = require('../src/config/env');
const knex = require('knex')(require('../knexfile')[env.NODE_ENV]);
knex.seed.run().then(() => knex.destroy()).catch((e) => { console.error(e); process.exit(1); });
