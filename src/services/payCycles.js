'use strict';
// Pay cycles. Each organization picks one (organizations.pay_cycle). A shift belongs to the
// cycle of the date it starts.
const { addDays } = require('../utils/time');

const lastDayOfMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-based
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const CYCLES = {
  semi_monthly(date) {
    const [y, m, d] = date.split('-').map(Number);
    return d <= 15
      ? { start: iso(y, m, 1), end: iso(y, m, 15) }
      : { start: iso(y, m, 16), end: iso(y, m, lastDayOfMonth(y, m)) };
  },
  monthly(date) {
    const [y, m] = date.split('-').map(Number);
    return { start: iso(y, m, 1), end: iso(y, m, lastDayOfMonth(y, m)) };
  },
  weekly(date, { anchor = '2026-01-05' } = {}) { return fixedLength(date, anchor, 7); },
  biweekly(date, { anchor = '2026-01-05' } = {}) { return fixedLength(date, anchor, 14); },
};

function fixedLength(date, anchor, days) {
  const diff = Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86400000);
  const start = addDays(anchor, Math.floor(diff / days) * days);
  return { start, end: addDays(start, days - 1) };
}

/** cycleFor('2026-11-20', 'semi_monthly') -> { start: '2026-11-16', end: '2026-11-30' } */
function cycleFor(date, kind = 'semi_monthly', opts) {
  const fn = CYCLES[kind];
  if (!fn) throw new Error(`Unknown pay cycle "${kind}"`);
  return fn(date, opts);
}

module.exports = { cycleFor, KINDS: Object.keys(CYCLES) };
