'use strict';
// Creates a real organization and its first admin login on the LIVE database. Run once per company.
// Never wipes anything; refuses if the company address (slug) already exists.
//
//   node scripts/prod-setup.js --slug transworld --name "Trans World Security" \
//        --admin-email you@company.com --admin-name "Your Name" [--template transworld] \
//        [--timezone America/Vancouver] [--pay-cycle semi_monthly] [--platform-email ops@company.com]
//
// --template transworld   also adds Trans World's client (Cirus), sites and teams. No shifts or demo users.
// --platform-email        also creates the Workdule platform owner login (organization list only).
//
// The passwords are printed ONCE: 16 random characters. Save them in your password manager.
const knex = require('knex')(require('../knexfile').production);
const { setupOrganization, setupPlatformOwner } = require('../src/services/orgSetup');

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    out[key] = next && !next.startsWith('--') ? (i += 1, next) : 'true';
  }
  return out;
}

const TEMPLATES = { transworld: () => require('../db/seed-data/transworld') };

(async () => {
  const a = args(process.argv.slice(2));
  if (a.help || !a.slug) {
    console.log('Usage: node scripts/prod-setup.js --slug transworld --name "Trans World Security" --admin-email you@company.com --admin-name "Your Name" [--template transworld] [--timezone America/Vancouver] [--platform-email ops@company.com]');
    process.exit(a.help ? 0 : 1);
  }
  let template = null;
  if (a.template) {
    if (!TEMPLATES[a.template]) { console.error(`Unknown template "${a.template}". Available: ${Object.keys(TEMPLATES).join(', ')}`); process.exit(1); }
    template = TEMPLATES[a.template]();
  }
  const result = await knex.transaction(async (trx) => {
    const r = await setupOrganization(trx, {
      slug: a.slug, name: a.name, timezone: a.timezone || template?.org?.timezone || 'America/Vancouver',
      payCycle: a['pay-cycle'], adminEmail: a['admin-email'], adminName: a['admin-name'], template,
    });
    if (a['platform-email']) r.platform = await setupPlatformOwner(trx, { email: a['platform-email'] });
    return r;
  });
  const domain = process.env.APP_DOMAIN || '<your-domain>';
  console.log(`\nCreated ${result.org.name}`);
  console.log(`  Login page:  https://${result.org.slug}.${domain}/login`);
  console.log(`  Admin:       ${result.admin.email}`);
  console.log(`  Password:    ${result.admin.password}`);
  if (result.platform) {
    console.log(result.platform.existed
      ? `  Platform owner ${result.platform.email} already existed (password unchanged).`
      : `  Platform owner: ${result.platform.email}  password: ${result.platform.password}  (log in at https://${domain}/login)`);
  }
  console.log('\nSave these passwords in your password manager now. They are not shown again.\n');
  await knex.destroy();
})().catch(async (e) => {
  console.error(`\n${e.message}\n`);
  await knex.destroy().catch(() => {});
  process.exit(1);
});
