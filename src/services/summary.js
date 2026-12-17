'use strict';
// Manager coverage summary, one block per date (format from the handover):
//   Wed Dec 9
//   24/7 coverage - Gursimran, Samrid
//   2nd additional coverage - 17:00 to 07:00 - Jivenjot (extended 1 hour: manager arrived late)
//   Overnight - Manpreet
// Which positions make up each line is org data (settings.summaryLines). Shift descriptions are
// added in brackets, which is where the officer writes reasons like "extended, manager late".
const { orgSettings } = require('../config/orgDefaults');
const { localToEpoch, crossesMidnight, addDays } = require('../utils/time');
const fmt = require('../utils/format');

const hhmm = (t) => String(t).slice(0, 5);
const header = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${fmt.DOW[d.getUTCDay()]} ${fmt.MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
};
const names = (list) => [...new Set(list.map((s) => s.guard_name || 'OPEN'))].join(', ');

function interval(s, tz) {
  const start = localToEpoch(s.date, s.start_time, tz);
  const end = localToEpoch(crossesMidnight(s.start_time, s.end_time) ? addDays(s.date, 1) : s.date, s.end_time, tz);
  return { start, end };
}

/** @param shifts rows with date, start_time, end_time, position_code, guard_name, description, status */
function dayBlock(org, date, shifts) {
  const tz = org.timezone;
  const lines = [header(date)];
  const today = shifts.filter((s) => s.date === date && s.status !== 'cancelled');
  for (const cfg of orgSettings(org).summaryLines) {
    const list = today.filter((s) => cfg.codes.includes(s.position_code))
      .sort((a, b) => interval(a, tz).start - interval(b, tz).start);
    if (!list.length) continue;
    const notes = [...new Set(list.map((s) => s.description).filter(Boolean))];
    const tail = notes.length ? ` (${notes.join('; ')})` : '';
    if (cfg.format === 'names') {
      lines.push(`${cfg.label} - ${names(list)}${tail}`);
    } else {
      // First start to last end (two rows of the same coverage = one stretch).
      const first = list[0];
      const last = list.reduce((a, s) => (interval(s, tz).end > interval(a, tz).end ? s : a), list[0]);
      lines.push(cfg.format === 'span'
        ? `${cfg.label} - starts ${hhmm(first.start_time)}, ends ${hhmm(last.end_time)} - ${names(list)}${tail}`
        : `${cfg.label} - ${hhmm(first.start_time)} to ${hhmm(last.end_time)} - ${names(list)}${tail}`);
    }
  }
  return lines.join('\n');
}

function summaryText(org, from, to, shifts) {
  const blocks = [];
  for (let d = from; d <= to; d = addDays(d, 1)) blocks.push(dayBlock(org, d, shifts));
  return blocks.join('\n\n');
}

module.exports = { summaryText, dayBlock };
