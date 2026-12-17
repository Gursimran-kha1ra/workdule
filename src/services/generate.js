'use strict';
// One click: draft shifts from client requirements.
// For each requirement in the date range, Workdule counts the shifts already planned for it
// (same site and date, not cancelled, a position that counts for coverage, covering the whole
// requirement time; drafts and open shifts count) and creates only the missing ones as OPEN
// DRAFTS with the requirement's times. Each existing shift covers one requirement slot at most,
// so running it again never creates duplicates. The scheduler then assigns a guard to each draft.
//
// Position: the requirement's own position; otherwise the position this site most often uses for
// shifts with the same start time (from the schedule history); otherwise the first position that
// counts for coverage. Nothing is hard-coded per company.
const { withOrg } = require('../db/tenant');
const { saveShift } = require('./shifts');
const { reqInterval } = require('./coverage');
const { scheduledInterval } = require('./hours');
const { addDays } = require('../utils/time');
const { audit } = require('./audit');

const hhmm = (t) => String(t).slice(0, 5);

async function plan({ org, from, to }) {
  return withOrg(org.id, async (t) => {
    const reqs = await t('requirements').where({ 'requirements.org_id': org.id }).whereBetween('requirements.date', [from, to])
      .join('sites', 'sites.id', 'requirements.site_id').where('sites.active', true)
      .select('requirements.*', 'sites.name as site_name')
      .orderBy([{ column: 'requirements.date' }, { column: 'requirements.start_time' }]);
    if (!reqs.length) return { reqs, missing: [] };
    const shifts = await t('shifts').where('shifts.org_id', org.id).whereBetween('shifts.date', [addDays(from, -1), addDays(to, 1)])
      .whereNot('shifts.status', 'cancelled').join('positions', 'positions.id', 'shifts.position_id')
      .where('positions.counts_for_coverage', true).select('shifts.*');
    const positions = await t('positions').where({ org_id: org.id, active: true }).orderBy('sort');
    const habit = await t('shifts').where({ org_id: org.id }).whereNot('status', 'cancelled')
      .select('site_id', 'start_time', 'position_id').count({ n: '*' }).groupBy('site_id', 'start_time', 'position_id');
    const coverPositions = new Set(positions.filter((p) => p.counts_for_coverage).map((p) => p.id));
    const fallback = positions.find((p) => p.counts_for_coverage) || positions[0];

    const pickPosition = (r) => {
      if (r.position_id && positions.some((p) => p.id === r.position_id)) return r.position_id;
      const best = habit.filter((h) => h.site_id === r.site_id && hhmm(h.start_time) === hhmm(r.start_time) && coverPositions.has(h.position_id))
        .sort((a, b) => Number(b.n) - Number(a.n))[0];
      return best ? best.position_id : fallback?.id;
    };

    const tz = org.timezone;
    const ivs = shifts.map((s) => ({ id: s.id, site: s.site_id, date: s.date, ...scheduledInterval(s, tz) }));
    const used = new Set();
    const missing = [];
    for (const r of reqs) {
      const iv = reqInterval(r, tz);
      let have = 0;
      for (const s of ivs) {
        if (have >= r.guards_needed) break;
        if (used.has(s.id) || s.site !== r.site_id || s.date !== r.date) continue;
        if (s.start <= iv.start && s.end >= iv.end) { used.add(s.id); have += 1; }
      }
      for (let i = have; i < r.guards_needed; i += 1) {
        missing.push({ requirement: r, site_id: r.site_id, site_name: r.site_name, date: r.date,
          start_time: hhmm(r.start_time), end_time: hhmm(r.end_time), position_id: pickPosition(r), label: r.label });
      }
    }
    return { reqs, missing };
  });
}

/** Creates the missing drafts. Returns { requirements, created, alreadyPlanned }. */
async function generateFromRequirements({ org, user, from, to, ip }) {
  const { reqs, missing } = await plan({ org, from, to });
  let created = 0;
  for (const x of missing) {
    if (!x.position_id) continue; // the company has no positions at all
    const r = await saveShift({
      org, user, confirm: true,
      input: { site_id: x.site_id, position_id: x.position_id, guard_id: '', date: x.date, start_time: x.start_time, end_time: x.end_time,
        description: x.label ? `From requirement: ${x.label}` : 'From client requirement' },
    });
    if (r.ok) created += 1;
  }
  const needed = reqs.reduce((n, r) => n + r.guards_needed, 0);
  await audit({ orgId: org.id, userId: user.id, action: 'shifts.generate', meta: { from, to, requirements: reqs.length, created }, ip });
  return { requirements: reqs.length, created, alreadyPlanned: needed - missing.length };
}

module.exports = { plan, generateFromRequirements };
