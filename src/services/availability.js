'use strict';
// Unavailability: a guard can't work a given date, or every week on a weekday; optionally only
// between two times (end at or before start = next day). Used by the schedule checks.
const { localToEpoch, crossesMidnight, addDays, isoWeekday } = require('../utils/time');

/** Intervals [start, end) in epoch ms for one availability row on one calendar date, or null. */
function blockOn(row, date, tz) {
  const applies = row.date ? row.date === date : Number(row.weekday) === isoWeekday(date);
  if (!applies) return null;
  if (!row.start_time) return { start: localToEpoch(date, '00:00', tz), end: localToEpoch(addDays(date, 1), '00:00', tz) };
  const start = localToEpoch(date, row.start_time, tz);
  const end = localToEpoch(crossesMidnight(row.start_time, row.end_time) ? addDays(date, 1) : date, row.end_time, tz);
  return { start, end };
}

/** Does [start, end) of a shift hit any unavailable block of this guard? Returns the first row or null. */
function conflict(rows, shiftInterval, shiftDate, tz) {
  for (const row of rows) {
    for (const d of [addDays(shiftDate, -1), shiftDate, addDays(shiftDate, 1)]) {
      const b = blockOn(row, d, tz);
      if (b && b.start < shiftInterval.end && shiftInterval.start < b.end) return row;
    }
  }
  return null;
}

const DOW = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const describe = (row, fmt) => {
  const when = row.date ? fmt.dowDdMon(row.date) : `Every ${DOW[row.weekday]}`;
  const time = row.start_time ? ` ${String(row.start_time).slice(0, 5)}–${String(row.end_time).slice(0, 5)}` : ' (all day)';
  return `${when}${time}${row.reason ? `: ${row.reason}` : ''}`;
};

module.exports = { blockOn, conflict, describe, DOW };
