'use strict';
// Shared seeding steps used by db/seeds and by the test setup.
// Runs as the OWNER role (knex instance passed in), which bypasses RLS, but still writes
// org_id explicitly on every row.
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const POSITIONS = require('./positions.default');
const IMPORT_RULES = require('./import-rules.default');
const { importRoster } = require('../../src/services/rosterImport');
const { localToEpoch, addDays, crossesMidnight } = require('../../src/utils/time');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');

function passwordFor(seedPassword) {
  return seedPassword || crypto.randomBytes(9).toString('base64url');
}

async function createOrg(knex, cfg) {
  const [org] = await knex('organizations')
    .insert({ ...cfg.org, settings: JSON.stringify({ importRules: IMPORT_RULES, nameAliases: cfg.aliases || {}, weekStartsOn: 1 }) })
    .returning('*');
  const orgId = org.id;
  await knex('positions').insert(POSITIONS.map((p) => ({ ...p, org_id: orgId })));
  const teams = await knex('teams').insert((cfg.teams || []).map((name, i) => ({ org_id: orgId, name, sort: (i + 1) * 10 }))).returning('*');
  const [client] = await knex('clients').insert({ org_id: orgId, name: cfg.client.name }).returning('*');
  for (const s of cfg.sites || []) await knex('sites').insert({ org_id: orgId, client_id: client.id, ...s });
  for (const name of cfg.guards || []) await knex('guards').insert({ org_id: orgId, name });
  return { org, teams, client };
}

async function createUsers(knex, orgId, users, seedPassword, log) {
  const created = [];
  for (const u of users) {
    const password = passwordFor(seedPassword);
    let guardId = null;
    if (u.guard) {
      const g = await knex('guards').where({ org_id: orgId }).whereRaw('lower(name) = lower(?)', [u.guard]).first();
      guardId = g?.id ?? null;
    }
    await knex('users').insert({
      org_id: orgId, email: u.email, name: u.name, role: u.role, guard_id: guardId,
      password_hash: await bcrypt.hash(password, 10),
    });
    created.push({ email: u.email, role: u.role, password });
  }
  if (log) for (const c of created) log(`    ${c.role.padEnd(20)} ${c.email.padEnd(30)} ${seedPassword ? '(SEED_PASSWORD)' : c.password}`);
  return created;
}

async function seedTransWorld(knex, cfg, { seedPassword, log = () => {} } = {}) {
  const { org, teams } = await createOrg(knex, cfg);
  const rules = IMPORT_RULES;
  log(`  ${org.name} (${org.slug})`);
  for (const imp of cfg.imports) {
    const st = await importRoster({
      org, file: path.join(DATA_DIR, imp.file), from: imp.from, to: imp.to, trx: knex,
      clientName: cfg.client.name, status: 'published', rules, aliases: cfg.aliases,
    });
    log(`    ${st.file.padEnd(36)} added ${String(st.added).padStart(3)}  open ${String(st.open).padStart(2)}  new guards: ${st.guardsCreated.join(', ') || '-'}`);
    if (st.unmapped.length) log(`      UNMAPPED: ${st.unmapped.join('; ')}`);
  }
  // Agreed actual times
  for (const c of cfg.corrections || []) {
    const g = await knex('guards').where({ org_id: org.id, name: c.guard }).first();
    const s = g && await knex('shifts').where({ org_id: org.id, guard_id: g.id, date: c.date }).orderBy('start_time').first();
    if (!s) { log(`    correction skipped (no shift): ${c.guard} ${c.date}`); continue; }
    const endDate = crossesMidnight(s.start_time, c.clockOut) ? addDays(s.date, 1) : s.date;
    await knex('time_entries').insert({
      org_id: org.id, shift_id: s.id, guard_id: g.id, note: c.note, source: 'manual', approved_at: knex.fn.now(),
      clock_out: new Date(localToEpoch(endDate, c.clockOut, org.timezone)),
    });
  }
  await knex('guards').where({ org_id: org.id }).whereIn('name', cfg.inactiveGuards || []).update({ status: 'inactive' });
  // Teams: show-call-only guards -> Event security, others -> Site security, overrides from cfg.teamOf
  const teamId = Object.fromEntries(teams.map((t) => [t.name, t.id]));
  await knex('guards').where({ org_id: org.id }).update({ team_id: teamId['Site security'] });
  await knex.raw(`UPDATE guards g SET team_id = ?::uuid WHERE g.org_id = ? AND NOT EXISTS (
      SELECT 1 FROM shifts s JOIN positions p ON p.id = s.position_id
      WHERE s.guard_id = g.id AND p.counts_for_coverage)`, [teamId['Event security'], org.id]);
  for (const [name, team] of Object.entries(cfg.teamOf || {})) {
    await knex('guards').where({ org_id: org.id, name }).update({ team_id: teamId[team] });
  }
  // Shift teams follow the position type.
  await knex.raw(`UPDATE shifts s SET team_id = CASE WHEN p.counts_for_coverage THEN ?::uuid ELSE ?::uuid END
      FROM positions p WHERE p.id = s.position_id AND s.org_id = ?`, [teamId['Site security'], teamId['Event security'], org.id]);

  await createUsers(knex, org.id, cfg.users, seedPassword, log);
  return org;
}

async function seedDemoOrg(knex, cfg, { seedPassword, log = () => {} } = {}) {
  const { org, client } = await createOrg(knex, cfg);
  log(`  ${org.name} (${org.slug})`);
  const site = await knex('sites').where({ org_id: org.id }).first();
  const pos = await knex('positions').where({ org_id: org.id, code: 'D1' }).first();
  const guard = await knex('guards').where({ org_id: org.id }).first();
  const [shift] = await knex('shifts').insert({
    org_id: org.id, site_id: site.id, position_id: pos.id, guard_id: guard.id, date: '2026-12-22',
    start_time: '07:00', end_time: '15:00', status: 'published', description: 'NS-Secret patrol route',
  }).returning('*');
  // One row in each Phase 1 table, so the cross-company tests have something to try to reach.
  await knex('shift_tasks').insert({ org_id: org.id, shift_id: shift.id, text: 'NS-Secret task' });
  await knex('shift_notes').insert({ org_id: org.id, shift_id: shift.id, body: 'NS-Secret note' });
  await knex('requirements').insert({ org_id: org.id, site_id: site.id, date: '2026-12-22', start_time: '07:00', end_time: '15:00', guards_needed: 1, label: 'NS-Secret req' });
  await knex('guard_pay_rates').insert({ org_id: org.id, guard_id: guard.id, rate: 31.5, effective_from: '2026-01-01' });
  await knex('message_logs').insert({ org_id: org.id, guard_id: guard.id, kind: 'schedule_update', channel: 'walink', body: 'NS-Secret message', status: 'ready' });
  const [openShift] = await knex('shifts').insert({ org_id: org.id, site_id: site.id, position_id: pos.id, date: '2026-12-23',
    start_time: '07:00', end_time: '15:00', status: 'published', description: 'NS-Secret open shift' }).returning('*');
  const guard2 = await knex('guards').where({ org_id: org.id }).whereNot({ id: guard.id }).first();
  await knex('open_shift_requests').insert({ org_id: org.id, shift_id: openShift.id, guard_id: guard2.id, note: 'NS-Secret request' });
  await knex('availability').insert({ org_id: org.id, guard_id: guard.id, weekday: 1, reason: 'NS-Secret availability' });
  await createUsers(knex, org.id, cfg.users, seedPassword, log);
  // One payroll question, so the cross-company tests have one to try to reach.
  const nsAdmin = await knex('users').where({ org_id: org.id }).whereIn('role', ['org_owner', 'org_admin']).first();
  // One company-made role, so the cross-company tests have one to try to reach.
  await knex('org_roles').insert({ org_id: org.id, key: 'c_nssecret01', kind: 'custom', label: 'NS-Secret role', added: ['schedule.view'] });
  if (nsAdmin) await knex('hours_queries').insert({ org_id: org.id, shift_id: shift.id, note: 'NS-Secret hours question', created_by: nsAdmin.id });
  return { org, client };
}

async function seedPlatformOwner(knex, email, seedPassword, log = () => {}) {
  const password = passwordFor(seedPassword);
  await knex('users').insert({ org_id: null, email, name: 'Workdule Ops', role: 'platform_owner', password_hash: await bcrypt.hash(password, 10) });
  log(`  Platform\n    ${'platform_owner'.padEnd(20)} ${email.padEnd(30)} ${seedPassword ? '(SEED_PASSWORD)' : password}`);
}

async function wipe(knex) {
  await knex.raw(`TRUNCATE org_roles, hours_queries, shift_alerts, login_codes, availability, open_shift_requests, message_logs, site_supervisors, requirements, shift_tasks, shift_notes, shift_events, time_entries, shifts, guard_pay_rates, users, password_resets, audit_log, guards,
    teams, positions, sites, clients, organizations, "session" RESTART IDENTITY CASCADE`);
}

module.exports = { seedTransWorld, seedDemoOrg, seedPlatformOwner, wipe };
