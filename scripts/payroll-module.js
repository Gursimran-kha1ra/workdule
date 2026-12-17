'use strict';
// Switch an organization's Payroll tab between the two modules.
//   node scripts/payroll-module.js --slug transworld              shows the current module
//   node scripts/payroll-module.js --slug transworld --module full    overtime + pay estimates on
//   node scripts/payroll-module.js --slug transworld --module hours   hours messages only (default)
// Works locally and in the Render Shell. Nothing else in the settings changes.
const knex = require('knex')(require('../knexfile').production);

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };

(async () => {
  const slug = arg('slug');
  const mod = arg('module');
  if (!slug) throw new Error('Usage: node scripts/payroll-module.js --slug transworld [--module hours|full]');
  if (mod && !['hours', 'full'].includes(mod)) throw new Error('--module must be "hours" or "full"');
  const org = await knex('organizations').where({ slug }).first();
  if (!org) throw new Error(`No organization "${slug}".`);
  if (mod) {
    await knex('organizations').where({ id: org.id }).update({
      settings: knex.raw(`jsonb_set(coalesce(settings, '{}'::jsonb), '{payroll}', coalesce(settings->'payroll', '{}'::jsonb) || ?::jsonb)`, [JSON.stringify({ module: mod })]),
    });
  }
  const now = (await knex('organizations').where({ id: org.id }).first()).settings?.payroll?.module || 'hours';
  console.log(`${org.name}: payroll module = ${now}${now === 'full' ? ' (overtime and pay estimates on)' : ' (hours messages only)'}`);
  console.log('The app picks this up within 30 seconds.');
  await knex.destroy();
})().catch(async (e) => { console.error(e.message); await knex.destroy().catch(() => {}); process.exit(1); });
