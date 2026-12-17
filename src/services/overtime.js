'use strict';
// Overtime ESTIMATE. Workdule flags and estimates; the payroll provider decides (HANDOVER.md).
// Default rules are BC's Employment Standards (gov.bc.ca, "Overtime pay"):
//   - 1.5x for time over 8 h in a day, up to 12 h; 2x for time over 12 h in a day
//   - 1.5x for time over 40 h in a week (Sunday-Saturday), counting only the first 8 h of each day
// A shift's hours count on the day it starts (a shift straddling midnight stays one day), which
// is also the rule Workdule uses for pay cycles. Averaging agreements and statutory holidays are
// NOT handled; the payroll provider applies those.
// Rules come from org settings (orgDefaults.overtime), never hard-coded per company.
const { addDays } = require('../utils/time');

const BC = Object.freeze({ dailyRegular: 8, dailyDouble: 12, weeklyRegular: 40, weekStartsOn: 0 });

const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** First day of the overtime week containing `date` (weekStartsOn: 0 = Sunday). */
function weekStart(date, weekStartsOn = 0) {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((dow - weekStartsOn + 7) % 7));
}

/**
 * items: one guard's shifts, each { key, date, start (epoch ms, for ordering), hours }.
 * Must include earlier days of the first week, so weekly overtime is counted correctly.
 * Returns Map key -> { regular, ot15, ot2 } (hours; they add up to `hours`).
 */
function allocate(items, rules = BC) {
  const r = { ...BC, ...rules };
  const sorted = [...items].sort((a, b) => (a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1));
  const out = new Map();
  const dayCum = new Map();
  const weekCum = new Map();
  for (const it of sorted) {
    const h = Math.max(0, Number(it.hours) || 0);
    const d0 = dayCum.get(it.date) || 0;
    dayCum.set(it.date, d0 + h);
    let regular = overlap(d0, d0 + h, 0, r.dailyRegular);
    const ot15Daily = overlap(d0, d0 + h, r.dailyRegular, r.dailyDouble);
    const ot2 = overlap(d0, d0 + h, r.dailyDouble, Infinity);
    // Weekly: only daily-regular hours count toward the weekly limit.
    const wk = weekStart(it.date, r.weekStartsOn);
    const w0 = weekCum.get(wk) || 0;
    weekCum.set(wk, w0 + regular);
    const weekly = overlap(w0, w0 + regular, r.weeklyRegular, Infinity);
    regular -= weekly;
    out.set(it.key, { regular, ot15: ot15Daily + weekly, ot2 });
  }
  return out;
}

module.exports = { allocate, weekStart, BC };
