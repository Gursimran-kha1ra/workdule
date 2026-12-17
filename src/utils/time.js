'use strict';
// Date/time helpers. Shifts are local wall-clock times in the organization's timezone; actual
// durations are computed through real instants so daylight-saving nights are paid correctly
// (e.g. 20:00-08:00 on the night clocks go back is 13 h worked, not 12).

const pad = (n) => String(n).padStart(2, '0');

/** '18:00' or '18:00:00' -> minutes since midnight */
const toMin = (t) => {
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
};
/** '18:00:00' -> '18:00' */
const hhmm = (t) => (t ? String(t).slice(0, 5) : '');

/** End at or before start = next day. */
const crossesMidnight = (start, end) => toMin(end) <= toMin(start);

/** 'YYYY-MM-DD' + n days */
function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** ISO weekday 1 (Mon) .. 7 (Sun) */
const isoWeekday = (iso) => ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** Start of the week containing `iso`. weekStartsOn: 1 = Monday, 7 = Sunday. */
function weekStart(iso, weekStartsOn = 1) {
  const back = (isoWeekday(iso) - weekStartsOn + 7) % 7;
  return addDays(iso, -back);
}

/** ISO-8601 week number */
function isoWeek(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}

const offsetCache = new Map();
function formatterFor(tz) {
  if (!offsetCache.has(tz)) {
    offsetCache.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return offsetCache.get(tz);
}

/** Offset of `tz` from UTC at instant `ms`, in minutes (Vancouver winter = -480). */
function tzOffsetMin(ms, tz) {
  const parts = Object.fromEntries(formatterFor(tz).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/** Local date + local time in `tz` -> epoch ms. */
function localToEpoch(isoDate, time, tz) {
  const [y, mo, d] = isoDate.split('-').map(Number);
  const [h, mi] = String(time).split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let ms = guess - tzOffsetMin(guess, tz) * 60000;
  const second = guess - tzOffsetMin(ms, tz) * 60000; // settle around DST changes
  if (second !== ms) ms = second;
  return ms;
}

/** epoch ms -> { date: 'YYYY-MM-DD', time: 'HH:MM' } in tz */
function epochToLocal(ms, tz) {
  const p = Object.fromEntries(formatterFor(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** Today's date in a timezone. */
const todayIn = (tz, now = Date.now()) => epochToLocal(now, tz).date;

module.exports = { pad, toMin, hhmm, crossesMidnight, addDays, isoWeekday, weekStart, isoWeek, tzOffsetMin, localToEpoch, epochToLocal, todayIn };
