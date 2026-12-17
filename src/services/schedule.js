'use strict';
// Builds the week grid and dashboard figures from shifts. Pure data shaping; views just render.
const m = require('../models');
const { can } = require('../policy');
const { scheduledHours, timeRange } = require('./hours');
const { longStretchShiftIds, runChecks, severityByShift } = require('./checks');
const { coverage } = require('./coverage');
const { orgSettings } = require('../config/orgDefaults');
const { addDays, weekStart, isoWeek, crossesMidnight, todayIn } = require('../utils/time');

/** Week to show: ?week=YYYY-MM-DD (any day in it), otherwise this week in the org's timezone. */
function resolveWeek(org, requested) {
  const startsOn = orgSettings(org).weekStartsOn;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(requested || '') ? requested : todayIn(org.timezone);
  const start = weekStart(day, startsOn);
  return { start, end: addDays(start, 6), days: [...Array(7)].map((_, i) => addDays(start, i)), week: isoWeek(start), today: todayIn(org.timezone) };
}

/** Checks + coverage for a date range (shared by the grid, dashboard and publish dialog). */
async function analyse(org, from, to, preloaded) {
  const tz = org.timezone;
  const shifts = preloaded || await m.shifts.forOrg(org.id).between(addDays(from, -1), addDays(to, 1));
  const [guards, requirements, sites, unavailable] = await Promise.all([
    m.guards.forOrg(org.id).all(),
    m.requirements.forOrg(org.id).between(addDays(from, -1), to),
    m.sites.forOrg(org.id).all(),
    m.availability.forOrg(org.id).all(),
  ]);
  const { gaps, segments } = coverage({ requirements, shifts, sites, tz, from, to });
  const issues = runChecks({ shifts, guards: new Map(guards.map((g) => [g.id, g])), tz, from, to, gaps, unavailable });
  return { shifts, guards, sites, requirements, gaps, segments, issues };
}

async function weekGrid(org, requestedWeek, user) {
  const tz = org.timezone;
  const wk = resolveWeek(org, requestedWeek);
  // One day either side so stretches across the week edges are measured correctly.
  const shifts = await m.shifts.forOrg(org.id).between(addDays(wk.start, -1), addDays(wk.end, 1));
  const { guards, sites, issues, gaps, requirements } = await analyse(org, wk.start, wk.end, shifts);
  const longIds = longStretchShiftIds(shifts, tz);
  const severity = severityByShift(issues);
  const inWeek = shifts.filter((s) => s.date >= wk.start && s.date <= wk.end).map((s) => ({
    ...s,
    hours: scheduledHours(s, tz),
    range: timeRange(s),
    overnight: crossesMidnight(s.start_time, s.end_time),
    long: longIds.has(s.id),
    draft: s.status === 'draft',
    open: !s.guard_id,
    severity: severity.get(s.id) || null,
    editable: user ? can(user, 'shifts.edit', s) : false,
  }));

  const withShifts = new Set(inWeek.map((s) => s.guard_id).filter(Boolean));
  const rows = guards
    .filter((g) => g.status === 'active' || withShifts.has(g.id))
    .map((g) => ({ id: g.id, name: g.name, inactive: g.status !== 'active' }));
  // People working this week first, then the rest alphabetically.
  rows.sort((a, b) => Number(withShifts.has(b.id)) - Number(withShifts.has(a.id)) || a.name.localeCompare(b.name));

  const cell = (guardId, day) => inWeek.filter((s) => (guardId ? s.guard_id === guardId : !s.guard_id) && s.date === day);
  const grid = [{ id: null, name: 'Open shifts', open: true }, ...rows].map((r) => {
    const mine = inWeek.filter((s) => (r.id ? s.guard_id === r.id : !s.guard_id));
    return { ...r, hours: mine.reduce((a, s) => a + s.hours, 0), count: mine.length, cells: wk.days.map((d) => cell(r.id, d)) };
  });

  const positions = await m.positions.forOrg(org.id).all();
  return {
    ...wk, grid, positions, sites, issues, gaps,
    hasRequirements: requirements.length > 0,
    drafts: inWeek.filter((s) => s.draft && (!user || can(user, 'shifts.publish', s))).length,
    totals: {
      shifts: inWeek.length,
      open: inWeek.filter((s) => s.open).length,
      hours: inWeek.filter((s) => !s.open).reduce((a, s) => a + s.hours, 0),
      longGuards: [...new Set(inWeek.filter((s) => s.long).map((s) => s.guard_name))].sort(),
      errors: issues.filter((i) => i.severity === 'error').length,
      warnings: issues.filter((i) => i.severity === 'warning').length,
    },
    openShifts: inWeek.filter((s) => s.open),
  };
}

module.exports = { weekGrid, resolveWeek, analyse };
