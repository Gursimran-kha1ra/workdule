'use strict';
// Time clock alerts.
//  - attention(): what needs the office's attention right now, for one user (supervisors see
//    their own sites only). Drives the badge on the Time clock tab and the on-screen alert.
//      missed  = published shift still running, guard on the app, no clock-in X minutes after
//               the start (orgDefaults.timeclock.missedAlertMin, default 15): on-screen alert
//      no_clock_in = the same after the shift ended: badge only (a review item, not an emergency)
//      late    = clocked in late, not approved yet
//      pending = clock-in sent for approval (outside the radius)
//    On-time clock-ins never raise anything.
//  - scan(): runs every minute on the server (startJob). Records each missed clock-in once in
//    shift_alerts and sends phone push to the site's supervisors and the office (push is off for
//    now, so this records only). Works with no browser open.
const db = require('../db/knex');
const { withOrg } = require('../db/tenant');
const timeclock = require('./timeclock');
const { scheduledInterval } = require('./hours');
const { orgSettings } = require('../config/orgDefaults');
const { addDays, todayIn, epochToLocal } = require('../utils/time');
const push = require('../adapters/push');
const { can } = require('../policy');
const fmt = require('../utils/format');

const MIN = 60000;
// Who gets missed clock-in pushes: the company's roles that approve hours for all sites
// (own-sites roles, e.g. supervisors, are added per site below).
const rolesSvc = require('../services/roles');
const { isOn } = require('./modules');
async function officeRoleKeys(t, orgId) {
  return (await rolesSvc.list(t, orgId)).filter((r) => r.perms.has('timeclock.approve') && r.scope === 'all').map((r) => r.key);
}

async function attention({ org, user, now = Date.now() }) {
  const cfg = orgSettings(org).timeclock;
  const today = todayIn(org.timezone, now);
  const rows = await timeclock.review({ org, user, from: addDays(today, -1), to: today, filter: 'review', now });
  const items = [];
  for (const r of rows) {
    let kind = null;
    // While the shift runs, a missed clock-in may mean an unguarded site: alert. After it ends it is
    // a review item (badge only, no pop-up): pay scheduled times, correct, or mark a no-show.
    if (r.missing && now >= r.start + cfg.missedAlertMin * MIN) kind = now < r.end ? 'missed' : 'no_clock_in';
    else if (r.status === 'pending') kind = 'pending';
    else if (r.entry_id && r.status !== 'approved' && (r.flags || []).includes('late')) kind = 'late';
    if (!kind) continue;
    items.push({
      id: r.id, kind, guard: r.guard_name, site: r.site_name, date: r.date,
      start: epochToLocal(r.start, org.timezone).time,
      minutes: Math.max(0, Math.round((now - r.start) / MIN)),
    });
  }
  const order = { missed: 0, pending: 1, late: 2, no_clock_in: 3 };
  items.sort((a, b) => order[a.kind] - order[b.kind] || b.minutes - a.minutes);
  // Open shifts: picked up by a guard (to confirm) and requests waiting (badge on the Open shifts tab).
  let requests = 0; const pickups = [];
  if (can(user, 'requests.decide')) {
    const openShifts = require('./openShifts'); // lazy: openShifts -> shifts -> ... would be circular at load time
    const [picked, asked] = await Promise.all([openShifts.pickupsForOffice({ org, user }), openShifts.forOffice({ org, user })]);
    requests = picked.length + asked.length;
    for (const p of picked) {
      pickups.push({ id: p.id, kind: 'pickup', guard: p.guard_name, site: p.site_name, when: `${fmt.dowDdMon(p.date)} ${p.range}`, check: (p.pickup_warnings || []).length > 0 });
    }
  }
  return { count: items.length, missed: items.filter((i) => i.kind === 'missed').length, items, requests, pickups };
}

/** Missed clock-ins for one organization that have not been alerted yet; records them. */
async function scanOrg(org, now = Date.now()) {
  if (!isOn(org, 'timeclock')) return 0; // module switched off for this company: no alerts
  const cfg = orgSettings(org).timeclock;
  const today = todayIn(org.timezone, now);
  const created = await withOrg(org.id, async (t) => {
    const candidates = await t('shifts').where('shifts.org_id', org.id).where('shifts.status', 'published')
      .whereNotNull('shifts.guard_id').whereBetween('shifts.date', [addDays(today, -1), today])
      .whereNotExists(t('time_entries').whereRaw('time_entries.shift_id = shifts.id'))
      .whereNotExists(t('shift_alerts').whereRaw("shift_alerts.shift_id = shifts.id AND shift_alerts.kind = 'missed_clock_in'"))
      .whereExists(t('users').whereRaw('users.org_id = shifts.org_id AND users.guard_id = shifts.guard_id AND users.active'))
      .join('guards', 'guards.id', 'shifts.guard_id').join('sites', 'sites.id', 'shifts.site_id')
      .select('shifts.id', 'shifts.date', 'shifts.start_time', 'shifts.end_time', 'shifts.site_id', 'guards.name as guard_name', 'sites.name as site_name');
    const due = candidates.filter((s) => {
      const iv = scheduledInterval(s, org.timezone);
      return now >= iv.start + cfg.missedAlertMin * MIN && now < iv.end;
    });
    const out = [];
    for (const s of due) {
      const [row] = await t('shift_alerts').insert({ org_id: org.id, shift_id: s.id, kind: 'missed_clock_in' })
        .onConflict(['org_id', 'shift_id', 'kind']).ignore().returning('*');
      if (!row) continue; // another server instance got it first
      const sup = await t('site_supervisors').where({ org_id: org.id, site_id: s.site_id }).pluck('user_id');
      const office = await t('users').where({ org_id: org.id, active: true }).whereIn('role', await officeRoleKeys(t, org.id)).pluck('id');
      out.push({ alert: row, shift: s, userIds: [...new Set([...sup, ...office])] });
    }
    return out;
  });
  for (const c of created) {
    const n = await push.notify({
      orgId: org.id, userIds: c.userIds, url: '/timeclock',
      title: 'Missed clock-in',
      body: `${c.shift.guard_name} has not clocked in at ${c.shift.site_name} (shift started ${String(c.shift.start_time).slice(0, 5)}).`,
    }).catch((e) => { console.error('push failed', e.message); return 0; });
    if (n) await withOrg(org.id, (t) => t('shift_alerts').where({ id: c.alert.id }).update({ push_sent: n }));
  }
  return created.length;
}

async function scan(now = Date.now()) {
  const orgs = await db('organizations').where({ status: 'active' });
  let n = 0;
  for (const org of orgs) {
    try { n += await scanOrg(org, now); } catch (e) { console.error(`alert scan failed for ${org.slug}:`, e.message); }
  }
  return n;
}

/** Every minute, never overlapping. Returns a stop function. */
function startJob({ everyMs = 60000 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await scan(); } finally { running = false; }
  };
  const timer = setInterval(tick, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { attention, scan, scanOrg, startJob };
