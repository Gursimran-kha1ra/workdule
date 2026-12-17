'use strict';
const env = require('./src/config/env');
const { createApp } = require('./src/app');
const db = require('./src/db/knex');
const { rlsProblems } = require('./src/db/safety');

const features = require('./src/config/features');

async function start() {
  // Refuse to run in production unless the database itself keeps companies apart (see src/db/safety.js).
  const { user, problems } = await rlsProblems(db);
  if (problems.length) {
    const msg = `Row-level security check failed for database user "${user}":\n  - ${problems.join('\n  - ')}`;
    if (env.isProd) { console.error(`\n${msg}\nRefusing to start.\n`); await db.destroy(); process.exit(1); }
    console.warn(`\n*** WARNING: ${msg} ***\n`);
  } else {
    console.log(`Database: connected as "${user}", row-level security enforced.`);
  }

  const app = createApp();
  if (features.weakLogin()) console.warn('\n*** WARNING: production with TWO_STEP not "required". Owners and admins sign in with a password only. ***\n');
  console.log(`Login: two-step=${features.twoStep}, email codes=${features.emailLoginCode}, invites=${features.userInvites}`);
  // Missed clock-in check every minute (records alerts; phone push when switched on).
  const stopAlerts = env.ALERTS_JOB ? require('./src/services/alerts').startJob() : () => {};
  const server = app.listen(env.PORT, () => {
    console.log(`Workdule running on port ${env.PORT}`);
    if (env.isProd) {
      console.log(`  Company logins: https://<company>.${env.APP_DOMAIN}/login`);
    } else {
      console.log(`  Organization finder:  http://${env.APP_DOMAIN}:${env.PORT}/`);
      console.log(`  Trans World login:    http://transworld.${env.APP_DOMAIN}:${env.PORT}/login`);
      if (env.ALLOW_ORG_QUERY) console.log(`  Without subdomains:   http://localhost:${env.PORT}/?org=transworld`);
    }
  });

  const shutdown = () => { stopAlerts(); server.close(() => db.destroy().then(() => process.exit(0))); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch(async (e) => {
  console.error('\nWorkdule could not start:', e.message);
  if (/ECONNREFUSED|ENOTFOUND/.test(e.message)) console.error('The database is not reachable. Check DATABASE_URL.');
  if (/password authentication failed/i.test(e.message)) console.error('Check the password in DATABASE_URL.');
  await db.destroy().catch(() => {});
  process.exit(1);
});
