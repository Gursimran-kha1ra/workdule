'use strict';
// Reads the "Roster" sheet of an Excel roster into plain rows. Only used on trusted files in
// Phase 0 (the seed). Before accepting uploads in Phase 1, see the note in README "Known risks".
const ExcelJS = require('exceljs');

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

/** Excel cell -> 'YYYY-MM-DD' or null. Accepts real dates and text like "07 Dec 2026". */
function toIsoDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -](\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // dd/mm/yyyy
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
}

/** Excel cell -> 'HH:MM' or null. Excel stores times as dates on 1899-12-30 (UTC) or day fractions. */
function toTime(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
  if (typeof v === 'number' && v >= 0 && v < 1) {
    const mins = Math.round(v * 1440);
    return `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`;
  }
  const m = String(v).trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
  return `${pad(h)}:${m[2]}`;
}

const cellValue = (c) => {
  const v = c?.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return v.result; // formula
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return v.text;
  }
  return v;
};

async function readRoster(filePath, { sheetName = 'Roster' } = {}) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.getWorksheet(sheetName) || wb.worksheets[0];
  const header = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => { header[i] = String(cellValue(c) ?? '').trim().toLowerCase(); });
  const col = (...names) => { for (const n of names) { const i = header.indexOf(n); if (i > 0) return i; } return null; };
  const ci = {
    date: col('date'), site: col('site'), label: col('coverage / shift', 'shift', 'coverage'),
    start: col('start'), end: col('end'), guard: col('guard'), status: col('column1', 'status'),
  };
  if (!ci.date || !ci.start || !ci.end) throw new Error(`${filePath}: needs Date, Start and End columns`);

  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n === 1) return;
    const get = (i) => (i ? cellValue(row.getCell(i)) : null);
    const date = toIsoDate(get(ci.date));
    const start = toTime(get(ci.start));
    const end = toTime(get(ci.end));
    if (!date || !start || !end) return;
    rows.push({
      rowNo: n, date, start, end,
      label: String(get(ci.label) ?? '').trim(),
      site: String(get(ci.site) ?? '').trim() || null,
      guard: get(ci.guard),
      status: String(get(ci.status) ?? '').trim().toLowerCase(),
    });
  });
  return rows;
}

module.exports = { readRoster, toIsoDate, toTime };
