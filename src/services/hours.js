'use strict';
// Hours rules, written once and used by the grid, dashboard, payroll and messages.
//  - End at or before start = next day.
//  - Approved actual sign-in / sign-out replace scheduled times for pay.
//  - Unpaid break minutes are subtracted.
//  - No-show and cancelled shifts pay 0 h.
//  - Durations use real instants in the org timezone (correct across DST changes).
const { localToEpoch, crossesMidnight, addDays, hhmm } = require('../utils/time');

const asMs = (v) => (v == null ? null : v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v));

/** Scheduled interval of a shift as epoch ms. */
function scheduledInterval(shift, tz) {
  const start = localToEpoch(shift.date, shift.start_time, tz);
  const endDate = crossesMidnight(shift.start_time, shift.end_time) ? addDays(shift.date, 1) : shift.date;
  const end = localToEpoch(endDate, shift.end_time, tz);
  return { start, end };
}

/** Interval used for pay: approved actual times win, each side independently. */
function workedInterval(shift, tz) {
  const sched = scheduledInterval(shift, tz);
  const approved = Boolean(shift.approved_at);
  return {
    start: approved && shift.clock_in ? asMs(shift.clock_in) : sched.start,
    end: approved && shift.clock_out ? asMs(shift.clock_out) : sched.end,
    adjusted: approved && Boolean(shift.clock_in || shift.clock_out),
  };
}

/** Scheduled hours (what the grid shows). */
function scheduledHours(shift, tz) {
  const { start, end } = scheduledInterval(shift, tz);
  return Math.max(0, (end - start) / 3600000 - (shift.break_min || 0) / 60);
}

/** Hours that count for pay. */
function payHours(shift, tz) {
  if (shift.status === 'cancelled' || shift.no_show) return 0;
  const { start, end } = workedInterval(shift, tz);
  return Math.max(0, (end - start) / 3600000 - (shift.break_min || 0) / 60);
}

/** "18:00–06:00" label for the grid. */
const timeRange = (shift) => `${hhmm(shift.start_time)}–${hhmm(shift.end_time)}`;

module.exports = { scheduledInterval, workedInterval, scheduledHours, payHours, timeRange };
