'use strict';
// Display formatting shared by views, messages and exports.
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const d = (iso) => new Date(`${iso}T00:00:00Z`);

/** 109.0833 -> "109.08", 13 -> "13" */
const hours = (h) => (h == null ? '' : String(Math.round(h * 100) / 100));
/** 109.0833 -> "109 h 05 min" */
function hoursMinutes(h) {
  const total = Math.round((h || 0) * 60);
  return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, '0')} min`;
}
const money = (n) => (n == null || n === '' ? '—' : `$${Number(n).toFixed(2)}`);
/** "Mon, 21" (grid header) */
const dayShort = (iso) => `${DOW[d(iso).getUTCDay()]}, ${d(iso).getUTCDate()}`;
/** "Monday, 21 December" */
const dayLong = (iso) => d(iso).toLocaleDateString('en-CA', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
/** "21 Dec" */
const dayMonth = (iso) => `${d(iso).getUTCDate()} ${MON[d(iso).getUTCMonth()]}`;
/** "Wed 04 Nov" (pay message lines) */
const dowDdMon = (iso) => `${DOW[d(iso).getUTCDay()]} ${String(d(iso).getUTCDate()).padStart(2, '0')} ${MON[d(iso).getUTCMonth()]}`;
const monthName = (iso) => MON[d(iso).getUTCMonth()];
const initials = (name) => (String(name || '?').split(/\s+/).filter((w) => /^\p{L}/u.test(w)).map((w) => w[0]).join('').slice(0, 2) || '?').toUpperCase();
const dateTime = (v) => (v ? new Date(v).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

module.exports = { DOW, MON, hours, hoursMinutes, money, dayShort, dayLong, dayMonth, dowDdMon, monthName, initials, dateTime };
