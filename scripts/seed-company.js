'use strict';
// Fills a company you created in the Norix panel with test data, so every role can be tried.
// LOCAL / TEST DATABASES ONLY: refuses to run with NODE_ENV=production.
//
//   node scripts/seed-company.js --slug matrixsecurity            add the test data (once)
//   node scripts/seed-company.js --slug matrixsecurity --reset    remove it again, then add it fresh
//   node scripts/seed-company.js --slug matrixsecurity --remove   only remove it
//
// Adds: 2 clients, 3 sites (with map pins and rates), 10 guards (one licence expired, one
// expiring), a login for every role, an "HR" company role, 4 weeks of shifts (last week
// worked with hours, this week published with open shifts, next week drafts), client
// requirements, a "can't work" day and an open-shift request.
// The company's Owner (made in the panel) is never touched.
// Passwords: SEED_PASSWORD from .env, else a random one printed per login.
// Everything added is tagged 'demo-seed', so --remove deletes only that.
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const env = require('../src/config/env');
const { todayIn, addDays, weekStart, localToEpoch, crossesMidnight } = require('../src/utils/time');

const TAG = 'demo-seed';
const HR_KEY = 'c_demohr0001';

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    const next = argv[i + 1];
    out[argv[i].slice(2)] = next && !next.startsWith('--') ? (i += 1, next) : true;
  }
  return out;
}

async function remove(knex, org) {
  const o = { org_id: org.id };
  const guardIds = knex('guards').select('id').where({ ...o, notes: TAG });
  const shiftIds = knex('shifts').select('id').where({ ...o, source: TAG });
  const siteIds = knex('sites').select('id').where(o).whereIn('client_id', knex('clients').select('id').where({ ...o, billing_notes: TAG }));
  const userIds = knex('users').select('id').where(o).where('email', 'like', `%@${org.slug}.demo`);
  await knex('time_entries').where(o).whereIn('shift_id', shiftIds).del();
  for (const t of ['open_shift_requests', 'shift_alerts', 'hours_queries', 'shift_events', 'shift_notes', 'shift_tasks']) {
    await knex(t).where(o).whereIn('shift_id', shiftIds).del();
  }
  await knex('shifts').where({ ...o, source: TAG }).del();
  await knex('requirements').where({ ...o, notes: TAG }).del();
  await knex('availability').where(o).whereIn('guard_id', guardIds).del();
  await knex('message_logs').where(o).whereIn('guard_id', guardIds).del();
  await knex('guard_pay_rates').where(o).whereIn('guard_id', guardIds).del();
  await knex('site_supervisors').where(o).whereIn('site_id', siteIds).del();
  await knex('site_supervisors').where(o).whereIn('user_id', userIds).del();
  for (const t of ['login_codes', 'password_resets']) await knex(t).where(o).whereIn('user_id', userIds).del();
  await knex('users').where(o).where('email', 'like', `%@${org.slug}.demo`).del();
  await knex('guards').where({ ...o, notes: TAG }).del();
  await knex('sites').where(o).whereIn('id', siteIds).del();
  await knex('clients').where({ ...o, billing_notes: TAG }).del();
  await knex('org_roles').where({ ...o, key: HR_KEY }).del();
}

async function seed(knex, org, seedPassword) {
  const o = { org_id: org.id };
  const today = todayIn(org.timezone);
  const mon = weekStart(today, 1);
  const pw = () => seedPassword || crypto.randomBytes(9).toString('base64url');

  // --- clients and sites (real Metro Vancouver spots, so the map pins make sense)
  const [c1] = await knex('clients').insert({ ...o, name: 'Harbourfront Properties', contact_name: 'Dana Lee', phone: '604 555 0101', billing_notes: TAG }).returning('*');
  const [c2] = await knex('clients').insert({ ...o, name: 'Metro Retail Group', contact_name: 'Sam Patel', phone: '604 555 0102', billing_notes: TAG }).returning('*');
  const SITES = [
    { client_id: c1.id, name: 'Harbourfront Tower', address: '200 Burrard St, Vancouver, BC', latitude: 49.287900, longitude: -123.115300, pay_rate: 22.50, bill_rate: 34.00 },
    { client_id: c1.id, name: 'Waterfront Parkade', address: '601 Cordova St W, Vancouver, BC', latitude: 49.285600, longitude: -123.111600, pay_rate: 21.00, bill_rate: 31.50 },
    { client_id: c2.id, name: 'Metrotown Mall', address: '4700 Kingsway, Burnaby, BC', latitude: 49.226700, longitude: -122.999700, pay_rate: 23.00, bill_rate: 36.00 },
  ];
  const sites = [];
  for (const s of SITES) sites.push((await knex('sites').insert({ ...o, ...s, geofence_radius_m: 50, location_source: 'manual' }).returning('*'))[0]);

  // --- guards
  const NAMES = ['Arjun Sandhu', 'Maria Lopez', 'Kevin Chen', 'Priyanka Gill', 'Omar Haddad', 'Lucy Tran', 'Daniel Brooks', 'Simran Kaur', 'Ahmed Khan', 'Nina Rossi'];
  const guards = [];
  for (const [i, name] of NAMES.entries()) {
    const expiry = i === 3 ? addDays(today, -10) : i === 6 ? addDays(today, 20) : addDays(today, 400 + i * 30); // one expired, one expiring
    const [g] = await knex('guards').insert({ ...o, name, phone: `604 555 02${String(i).padStart(2, '0')}`, email: `${name.split(' ')[0].toLowerCase()}@example.com`,
      employee_no: `MX-${100 + i}`, licence_no: `BC-${20000 + i * 7}`, licence_expiry: expiry, status: 'active', notes: TAG }).returning('*');
    guards.push(g);
    await knex('guard_pay_rates').insert({ ...o, guard_id: g.id, rate: 20 + (i % 4), effective_from: addDays(today, -365) });
  }

  // --- the HR role (company-made): logins and people, nothing else
  await knex('org_roles').insert({ ...o, key: HR_KEY, kind: 'custom', label: 'HR', scope: 'all',
    added: ['dashboard.view', 'guards.view', 'guards.manage', 'users.manage', 'availability.view'] });

  // --- a login for every role. The guard and supervisor logins are linked to guard records.
  const d = `@${org.slug}.demo`;
  const USERS = [
    { email: `admin${d}`, name: 'Alex Admin', role: 'org_admin' },
    { email: `accounts${d}`, name: 'Riya (Account manager)', role: 'account_manager' },
    { email: `scheduler${d}`, name: 'Sam (Scheduler)', role: 'scheduling_officer' },
    { email: `payroll${d}`, name: 'Paula (Payroll)', role: 'payroll' },
    { email: `hr${d}`, name: 'Hana (HR)', role: HR_KEY },
    { email: `supervisor${d}`, name: 'Arjun Sandhu (Supervisor)', role: 'supervisor', guard: guards[0] },
    { email: `guard${d}`, name: 'Maria Lopez', role: 'guard', guard: guards[1] },
    { email: `guard2${d}`, name: 'Kevin Chen', role: 'guard', guard: guards[2] },
  ];
  const logins = [];
  for (const u of USERS) {
    const password = pw();
    const [row] = await knex('users').insert({ ...o, email: u.email, name: u.name, role: u.role, guard_id: u.guard?.id ?? null,
      password_hash: await bcrypt.hash(password, 10) }).returning('*');
    logins.push({ ...u, id: row.id, password });
  }
  const sup = logins.find((l) => l.role === 'supervisor');
  await knex('site_supervisors').insert({ ...o, site_id: sites[0].id, user_id: sup.id }); // supervisor looks after Harbourfront Tower

  // --- shifts: day 07-15 and night 19-07 at each site, every day, for 4 weeks
  const pos = (await knex('positions').where({ ...o, active: true, counts_for_coverage: true }).orderBy('sort').first())
    || (await knex('positions').where(o).first());
  const team = await knex('teams').where(o).orderBy('sort').first();
  const rateOf = (g, s) => Math.max(Number(s.pay_rate), 20 + (guards.indexOf(g) % 4));
  let n = 0; const shiftRows = [];
  for (let w = -1; w <= 2; w += 1) {
    for (let day = 0; day < 7; day += 1) {
      const date = addDays(mon, w * 7 + day);
      for (const [si, site] of sites.entries()) {
        for (const [start, end] of [['07:00', '15:00'], ['19:00', '07:00']]) {
          n += 1;
          // rotate guards; leave some shifts open (every 9th) so open shifts and gaps exist
          const g = n % 9 === 0 ? null : guards[(n + si) % guards.length];
          const status = w <= 0 ? 'published' : 'draft'; // last + this week published, next weeks drafts
          shiftRows.push({ ...o, site_id: site.id, position_id: pos.id, team_id: team?.id ?? null, guard_id: g?.id ?? null, date, start_time: start, end_time: end,
            status, source: TAG, break_min: 0,
            published_at: status === 'published' ? knex.fn.now() : null,
            pay_rate_snapshot: status === 'published' && g ? rateOf(g, site) : null,
            bill_rate_snapshot: status === 'published' ? site.bill_rate : null });
        }
      }
    }
  }
  const shifts = await knex('shifts').insert(shiftRows).returning('*');

  // --- last week: worked and approved hours (Payroll and Time clock have something to show)
  const admin = logins.find((l) => l.role === 'org_admin');
  const lastWeek = shifts.filter((s) => s.guard_id && s.date < mon);
  for (const [i, s] of lastWeek.entries()) {
    const startMs = localToEpoch(s.date, String(s.start_time).slice(0, 5), org.timezone);
    const endDate = crossesMidnight(s.start_time, s.end_time) ? addDays(s.date, 1) : s.date;
    const endMs = localToEpoch(endDate, String(s.end_time).slice(0, 5), org.timezone);
    const late = i % 11 === 0 ? 12 * 60000 : 0; // a few late clock-ins
    await knex('time_entries').insert({ ...o, shift_id: s.id, guard_id: s.guard_id, source: 'app',
      clock_in: new Date(startMs + late), clock_out: new Date(endMs), recorded_in_at: new Date(startMs + late), recorded_out_at: new Date(endMs),
      status: i % 13 === 0 ? 'pending' : 'approved', approved_by: i % 13 === 0 ? null : admin.id, approved_at: i % 13 === 0 ? null : knex.fn.now(),
      flags: late ? ['late'] : [], exception_reason: i % 13 === 0 ? 'Phone GPS not working at the gate' : null });
  }

  // --- client requirements for the next two weeks (2 guards days at the mall; drafts cover only 1)
  const reqs = [];
  for (let day = 7; day < 21; day += 1) {
    const date = addDays(mon, day);
    for (const site of sites) {
      reqs.push({ ...o, site_id: site.id, date, start_time: '07:00', end_time: '15:00', guards_needed: site === sites[2] ? 2 : 1, label: 'Day', notes: TAG, position_id: pos.id });
      reqs.push({ ...o, site_id: site.id, date, start_time: '19:00', end_time: '07:00', guards_needed: 1, label: 'Night', notes: TAG, position_id: pos.id });
    }
  }
  await knex('requirements').insert(reqs);

  // --- a "can't work" rule and an open-shift request from the guard login
  await knex('availability').insert({ ...o, guard_id: guards[1].id, weekday: 7, reason: 'Sundays off (family)' });
  const open = shifts.find((s) => !s.guard_id && s.status === 'published' && s.date >= today);
  if (open) await knex('open_shift_requests').insert({ ...o, shift_id: open.id, guard_id: guards[2].id, note: 'Happy to take this one' });

  return { logins, counts: { sites: sites.length, guards: guards.length, shifts: shifts.length, hours: lastWeek.length, requirements: reqs.length } };
}

(async () => {
  const a = args(process.argv.slice(2));
  if (env.isProd) { console.error('Refusing: this adds fake people and shifts. Never run it on the live database.'); process.exit(1); }
  if (!a.slug) { console.error('Usage: node scripts/seed-company.js --slug <company address> [--reset | --remove]'); process.exit(1); }
  const knex = require('knex')(require('../knexfile')[env.NODE_ENV]);
  try {
    const org = await knex('organizations').where({ slug: String(a.slug).toLowerCase() }).first();
    if (!org) {
      const all = await knex('organizations').pluck('slug');
      throw new Error(`No company with the address "${a.slug}". Companies: ${all.join(', ')}`);
    }
    const already = await knex('guards').where({ org_id: org.id, notes: TAG }).first();
    if (a.remove || a.reset) {
      await knex.transaction((t) => remove(t, org));
      console.log(`Removed the test data from ${org.name}.`);
      if (a.remove) return;
    } else if (already) {
      throw new Error(`${org.name} already has the test data. Use --reset to replace it or --remove to delete it.`);
    }
    const r = await knex.transaction((t) => seed(t, org, env.SEED_PASSWORD));
    const port = env.PORT === 80 ? '' : `:${env.PORT}`;
    console.log(`\n${org.name}: ${r.counts.sites} sites, ${r.counts.guards} guards, ${r.counts.shifts} shifts, ${r.counts.hours} worked shifts with hours, ${r.counts.requirements} requirements.`);
    console.log(`Sign in at http://${org.slug}.${env.APP_DOMAIN}${port}/login   (or http://${env.APP_DOMAIN}${port}/login?org=${org.slug})\n`);
    for (const l of r.logins) {
      console.log(`  ${(l.role === HR_KEY ? 'HR (company role)' : l.role).padEnd(20)} ${l.email.padEnd(34)} ${env.SEED_PASSWORD ? '(your SEED_PASSWORD)' : l.password}`);
    }
    console.log('\n  The Owner login you made in the panel is unchanged.');
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    await knex.destroy();
  }
})();
