'use strict';
// Hours export formats. A company's payroll software picks one (settings.payroll.exportFormat).
// To support a new company's software, add an entry to FORMATS: build(report, { pay }) -> string.
// Keep the columns each software expects in the import template; never add totals rows to a CSV.

/** Text cells: stop spreadsheet formula injection (a name starting with = + - @ becomes text). */
const safeText = (v) => {
  const s = v == null ? '' : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};
/** CSV cell: quote when needed, double any quote characters. */
const csvCell = (v) => {
  const s = safeText(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const num = (n) => (n == null ? '' : Number(n).toFixed(2));

/** Each shift that counts toward hours in this cycle, one row per shift. */
function rowsOf(report) {
  return report.guards.flatMap((g) => g.shifts
    .filter((x) => x.hours > 0 && !x.cancelled)
    .map((x) => ({ guard: g, shift: x })));
}

function buildCsv(report, { pay }) {
  const head = ['Guard', 'Date', 'Site', 'Position', 'Start', 'End', 'Hours', 'Approved'];
  if (pay) head.push('Rate', 'Estimated pay');
  const lines = [head.map(csvCell).join(',')];
  for (const { guard, shift: x } of rowsOf(report)) {
    const cells = [guard.name, x.date, x.site, x.position, x.from, x.to, num(x.hours), x.approved ? 'yes' : 'no'];
    if (pay) cells.push(num(x.rate), num(x.pay));
    lines.push(cells.map(csvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function buildText(report, { pay }) {
  const lab = `${report.cycle.start} to ${report.cycle.end}`;
  const out = [`Hours for pay cycle ${lab}`, ''];
  for (const g of report.guards) {
    out.push(`${g.name}: ${num(g.hours)} h`);
    for (const x of g.shifts.filter((s) => s.hours > 0 && !s.cancelled)) {
      out.push(`  ${x.date} | ${x.site} | ${x.from} - ${x.to} | ${num(x.hours)} h${x.approved ? '' : ' (not approved)'}${pay && x.pay != null ? ` | est. $${num(x.pay)}` : ''}`);
    }
  }
  out.push('', `Total hours: ${num(report.totals.hours)}`);
  return `${out.join('\n')}\n`;
}

const FORMATS = {
  csv: { key: 'csv', label: 'CSV file (for payroll software import)', ext: 'csv', mime: 'text/csv', build: buildCsv },
  text: { key: 'text', label: 'Plain text (for testing)', ext: 'txt', mime: 'text/plain', build: buildText },
};

const DEFAULT_FORMAT = 'csv';
const formatKeys = () => Object.keys(FORMATS);

/** The format for a key; unknown keys fall back to the default rather than failing. */
function formatFor(key) {
  return FORMATS[key] || FORMATS[DEFAULT_FORMAT];
}

module.exports = { FORMATS, DEFAULT_FORMAT, formatKeys, formatFor, buildCsv, buildText, csvCell, safeText };
