'use strict';
// Schedule checks, used by the grid, the shift editor (before saving) and publishing.
// Each issue: { kind, severity: 'error'|'warning'|'info', date, guardId, shiftIds, text }.
//   overlap  error    same guard booked twice at the same time
//   inactive error    shift given to an inactive guard
//   licence  error / warning   licence expired on the shift date / expires within 30 days
//   long     warning  continuous stretch over 12 h (shifts 30 min or less apart join)
//   rest     warning  under 8 h rest between stretches
//   gap      warning  fewer guards on site than the client requires (see coverage.js)
//   unavailable warning guard marked themselves unavailable at that time
//   open     info     nobody assigned
const { workedInterval } = require('./hours');
const { epochToLocal, addDays } = require('../utils/time');
const fmt = require('../utils/format');
const availability = require('./availability');

const RULES = Object.freeze({
  STRETCH_JOIN_GAP_MIN: 30,
  LONG_STRETCH_H: 12, // BC double time after 12 h
  OVERTIME_AFTER_H: 8,
  MIN_REST_H: 8,
  LICENCE_WARN_DAYS: 30,
});

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };
const active = (s) => s.status !== 'cancelled' && !s.no_show;

/** "Wed 23 Dec 06:00" in the org timezone */
const when = (ms, tz) => { const l = epochToLocal(ms, tz); return `${fmt.dowDdMon(l.date)} ${l.time}`; };

/** Group each guard's shifts into continuous stretches. Returns [{ guardId, shifts, start, end, hours }]. */
function stretches(shifts, tz, rules = RULES) {
  const byGuard = new Map();
  for (const s of shifts) {
    if (!s.guard_id || !active(s)) continue;
    const iv = workedInterval(s, tz);
    if (!byGuard.has(s.guard_id)) byGuard.set(s.guard_id, []);
    byGuard.get(s.guard_id).push({ s, ...iv });
  }
  const out = [];
  const gap = rules.STRETCH_JOIN_GAP_MIN * 60000;
  for (const [guardId, list] of byGuard) {
    list.sort((a, b) => a.start - b.start);
    let cur = null;
    for (const x of list) {
      if (cur && x.start <= cur.end + gap) { // 30 min or less apart = one stretch
        cur.shifts.push(x.s);
        cur.end = Math.max(cur.end, x.end);
      } else {
        if (cur) out.push(cur);
        cur = { guardId, shifts: [x.s], start: x.start, end: x.end };
      }
    }
    if (cur) out.push(cur);
  }
  return out.map((st) => ({ ...st, hours: (st.end - st.start) / 3600000 }));
}

/** Set of shift ids that are part of a stretch over 12 h. */
function longStretchShiftIds(shifts, tz, rules = RULES) {
  const ids = new Set();
  for (const st of stretches(shifts, tz, rules)) {
    if (st.hours > rules.LONG_STRETCH_H) st.shifts.forEach((s) => ids.add(s.id));
  }
  return ids;
}

/**
 * @param {object} p
 * @param {Array} p.shifts      shift rows with guard_id, site_name, position_name (a day or two around the window is best)
 * @param {Map|object} p.guards guard rows by id (name, status, licence_expiry)
 * @param {string} p.tz
 * @param {string} p.from       YYYY-MM-DD, issues starting before this are dropped
 * @param {string} p.to         YYYY-MM-DD inclusive
 * @param {Array} [p.gaps]      coverage gaps from coverage.js
 */
function runChecks({ shifts, guards, tz, from, to, gaps = [], unavailable = [], rules = RULES }) {
  const g = guards instanceof Map ? guards : new Map(Object.entries(guards || {}));
  const nameOf = (id) => g.get(id)?.name ?? 'Guard';
  const inWindow = (d) => d >= from && d <= to;
  const issues = [];

  // Overlaps: per guard, any shift starting before the previous one ended.
  const byGuard = new Map();
  for (const s of shifts) {
    if (!s.guard_id || !active(s)) continue;
    if (!byGuard.has(s.guard_id)) byGuard.set(s.guard_id, []);
    byGuard.get(s.guard_id).push({ s, ...workedInterval(s, tz) });
  }
  for (const [gid, list] of byGuard) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) {
      for (let j = 0; j < i; j++) {
        const a = list[j]; const b = list[i];
        if (b.start < a.end && inWindow(b.s.date)) {
          issues.push({ kind: 'overlap', severity: 'error', date: b.s.date, guardId: gid, shiftIds: [a.s.id, b.s.id],
            text: `${nameOf(gid)} is booked twice: ${when(a.start, tz)}–${epochToLocal(a.end, tz).time} (${a.s.position_name || 'shift'}) and ${when(b.start, tz)}–${epochToLocal(b.end, tz).time} (${b.s.position_name || 'shift'})` });
        }
      }
    }
  }

  // Long stretches and short rest.
  const all = stretches(shifts, tz, rules);
  const byG = new Map();
  for (const st of all) { if (!byG.has(st.guardId)) byG.set(st.guardId, []); byG.get(st.guardId).push(st); }
  for (const [gid, list] of byG) {
    list.sort((a, b) => a.start - b.start);
    list.forEach((st, i) => {
      const date = epochToLocal(st.start, tz).date;
      if (st.hours > rules.LONG_STRETCH_H && inWindow(date)) {
        issues.push({ kind: 'long', severity: 'warning', date, guardId: gid, shiftIds: st.shifts.map((s) => s.id),
          text: `${nameOf(gid)} works ${fmt.hoursMinutes(st.hours)} straight (${when(st.start, tz)} to ${when(st.end, tz)}): over ${rules.LONG_STRETCH_H} h` });
      }
      if (i > 0) {
        const rest = (st.start - list[i - 1].end) / 3600000;
        if (rest < rules.MIN_REST_H && inWindow(date)) {
          issues.push({ kind: 'rest', severity: 'warning', date, guardId: gid, shiftIds: [...list[i - 1].shifts, ...st.shifts].map((s) => s.id),
            text: `${nameOf(gid)} gets only ${fmt.hoursMinutes(rest)} rest before ${when(st.start, tz)} (${rules.MIN_REST_H} h minimum)` });
        }
      }
    });
  }

  // Per-shift checks.
  for (const s of shifts) {
    if (!active(s) || !inWindow(s.date)) continue;
    if (!s.guard_id) {
      issues.push({ kind: 'open', severity: 'info', date: s.date, guardId: null, shiftIds: [s.id],
        text: `Open: ${fmt.dowDdMon(s.date)} ${s.position_name || ''} ${String(s.start_time).slice(0, 5)}–${String(s.end_time).slice(0, 5)} at ${s.site_name || 'site'}`.replace(/\s+/g, ' ') });
      continue;
    }
    const guard = g.get(s.guard_id);
    if (!guard) continue;
    const mine = unavailable.filter((u) => u.guard_id === s.guard_id);
    if (mine.length) {
      const hit = availability.conflict(mine, workedInterval(s, tz), s.date, tz);
      if (hit) {
        issues.push({ kind: 'unavailable', severity: 'warning', date: s.date, guardId: s.guard_id, shiftIds: [s.id],
          text: `${guard.name} marked themselves unavailable (${availability.describe(hit, fmt)}) but is booked ${fmt.dowDdMon(s.date)} ${String(s.start_time).slice(0, 5)}–${String(s.end_time).slice(0, 5)}` });
      }
    }
    if (guard.status === 'inactive') {
      issues.push({ kind: 'inactive', severity: 'error', date: s.date, guardId: s.guard_id, shiftIds: [s.id],
        text: `${guard.name} is marked inactive but is booked on ${fmt.dowDdMon(s.date)}` });
    }
    if (guard.licence_expiry) {
      if (guard.licence_expiry < s.date) {
        issues.push({ kind: 'licence', severity: 'error', date: s.date, guardId: s.guard_id, shiftIds: [s.id],
          text: `${guard.name}'s security licence expired on ${fmt.dayMonth(guard.licence_expiry)} ${guard.licence_expiry.slice(0, 4)} (shift ${fmt.dowDdMon(s.date)})` });
      } else if (guard.licence_expiry <= addDays(s.date, rules.LICENCE_WARN_DAYS)) {
        issues.push({ kind: 'licence', severity: 'warning', date: s.date, guardId: s.guard_id, shiftIds: [s.id],
          text: `${guard.name}'s security licence expires on ${fmt.dayMonth(guard.licence_expiry)} ${guard.licence_expiry.slice(0, 4)}` });
      }
    }
  }

  for (const gap of gaps) {
    if (!inWindow(gap.date)) continue;
    issues.push({ kind: 'gap', severity: 'warning', date: gap.date, guardId: null, shiftIds: [],
      text: `${gap.siteName}: short ${gap.need - gap.have} guard${gap.need - gap.have > 1 ? 's' : ''} ${when(gap.start, tz)}–${epochToLocal(gap.end, tz).time} (client needs ${gap.need}, ${gap.have} on site)` });
  }

  // Licence / inactive issues repeat per shift: keep one per guard per kind per day.
  const seen = new Set();
  const unique = issues.filter((i) => {
    if (!['licence', 'inactive'].includes(i.kind)) return true;
    const k = `${i.kind}|${i.guardId}|${i.severity}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  unique.sort((a, b) => a.date.localeCompare(b.date) || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  return unique;
}

/** Issues that involve one shift id (for the editor). */
const issuesFor = (issues, shiftId) => issues.filter((i) => i.shiftIds.includes(shiftId));

/** Map shiftId -> worst severity, for chip badges. */
function severityByShift(issues) {
  const m = new Map();
  for (const i of issues) {
    if (i.severity === 'info') continue;
    for (const id of i.shiftIds) {
      const cur = m.get(id);
      if (!cur || SEVERITY_ORDER[i.severity] < SEVERITY_ORDER[cur]) m.set(id, i.severity);
    }
  }
  return m;
}

module.exports = { RULES, stretches, longStretchShiftIds, runChecks, issuesFor, severityByShift };
