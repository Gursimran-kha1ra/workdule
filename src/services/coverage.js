'use strict';
// Coverage: the client's requirements vs. guards actually on site, per site, as exact time segments.
// Counts assigned, non-cancelled shifts whose position counts as site coverage (show calls don't).
// Draft shifts count, so officers see gaps while planning. Approved actual times are used when present.
const { workedInterval } = require('./hours');
const { localToEpoch, crossesMidnight, addDays, epochToLocal } = require('../utils/time');

function reqInterval(r, tz) {
  const start = localToEpoch(r.date, r.start_time, tz);
  const endDate = crossesMidnight(r.start_time, r.end_time) ? addDays(r.date, 1) : r.date;
  return { start, end: localToEpoch(endDate, r.end_time, tz) };
}

/**
 * @param {object} p
 * @param {Array} p.requirements  rows: site_id, date, start_time, end_time, guards_needed
 * @param {Array} p.shifts        rows: site_id, guard_id, status, counts_for_coverage, date, start_time, end_time (+ actual times)
 * @param {Array} p.sites         rows: id, name
 * @param {string} p.from, p.to   YYYY-MM-DD inclusive window
 * @returns {{ segments: Array, gaps: Array }}  each { siteId, siteName, start, end, date, need, have, guardIds }
 */
function coverage({ requirements, shifts, sites, tz, from, to }) {
  const winStart = localToEpoch(from, '00:00', tz);
  const winEnd = localToEpoch(addDays(to, 1), '00:00', tz);
  const siteName = Object.fromEntries((sites || []).map((s) => [s.id, s.name]));
  const segments = [];

  const siteIds = [...new Set(requirements.map((r) => r.site_id))];
  for (const siteId of siteIds) {
    const reqs = requirements.filter((r) => r.site_id === siteId).map((r) => ({ ...reqInterval(r, tz), need: r.guards_needed }));
    const on = shifts
      .filter((s) => s.site_id === siteId && s.guard_id && s.status !== 'cancelled' && !s.no_show && s.counts_for_coverage !== false)
      .map((s) => ({ ...workedInterval(s, tz), guardId: s.guard_id }));

    const points = new Set([winStart, winEnd]);
    for (const x of [...reqs, ...on]) {
      if (x.start > winStart && x.start < winEnd) points.add(x.start);
      if (x.end > winStart && x.end < winEnd) points.add(x.end);
    }
    const sorted = [...points].sort((a, b) => a - b);
    let prev = null;
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i]; const b = sorted[i + 1];
      const need = reqs.filter((r) => r.start <= a && a < r.end).reduce((n, r) => n + r.need, 0);
      const guardIds = [...new Set(on.filter((s) => s.start <= a && a < s.end).map((s) => s.guardId))];
      const have = guardIds.length;
      if (prev && prev.need === need && prev.have === have) { prev.end = b; continue; }
      prev = { siteId, siteName: siteName[siteId] || 'Site', start: a, end: b, need, have, guardIds };
      segments.push(prev);
    }
  }
  for (const s of segments) s.date = epochToLocal(s.start, tz).date;
  return { segments, gaps: segments.filter((s) => s.have < s.need) };
}

module.exports = { coverage, reqInterval };
