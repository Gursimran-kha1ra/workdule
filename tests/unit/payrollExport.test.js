// Hours export: CSV/text formats, spreadsheet-safe cells, and recipient checks.
import { describe, it, expect } from 'vitest';
const { buildCsv, buildText, csvCell, safeText, formatFor, FORMATS } = require('../../src/adapters/payrollExport');
const { normalizeRecipient } = require('../../src/services/payrollExport');

const report = {
  cycle: { start: '2026-11-01', end: '2026-11-15' },
  totals: { hours: 13.75 },
  guards: [{
    name: 'Smith, "Ann"', hours: 13.75,
    shifts: [
      { date: '2026-11-04', site: 'Main Site', position: 'Guard', from: '18:00', to: '07:45', hours: 13.75, approved: true, rate: 20, pay: 275, cancelled: false },
      { date: '2026-11-05', site: 'Mall', position: 'Guard', from: '08:00', to: '08:00', hours: 0, approved: false, rate: null, pay: null, cancelled: true },
    ],
  }],
};

describe('hours export formats', () => {
  it('CSV has a header, one row per worked shift, and quotes names with commas or quotes', () => {
    const csv = buildCsv(report, { pay: false });
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('Guard,Date,Site,Position,Start,End,Hours,Approved');
    expect(lines).toHaveLength(2); // the cancelled shift is left out
    expect(lines[1]).toBe('"Smith, ""Ann""",2026-11-04,Main Site,Guard,18:00,07:45,13.75,yes');
  });

  it('CSV adds rate and pay only when the company runs the full module', () => {
    const csv = buildCsv(report, { pay: true });
    expect(csv.split('\r\n')[0]).toBe('Guard,Date,Site,Position,Start,End,Hours,Approved,Rate,Estimated pay');
    expect(csv).toMatch(/,20\.00,275\.00\r\n/);
  });

  it('text format is readable and has no CSV header', () => {
    const t = buildText(report, { pay: false });
    expect(t).toMatch(/^Hours for pay cycle 2026-11-01 to 2026-11-15/);
    expect(t).toMatch(/Smith, "Ann": 13\.75 h/);
    expect(t).not.toMatch(/Approved/);
  });

  it('formula-looking text is neutralised so spreadsheets do not run it', () => {
    expect(safeText('=HYPERLINK("x")')).toBe("'=HYPERLINK(\"x\")");
    expect(csvCell('+1 604')).toBe("'+1 604");
    expect(csvCell('plain')).toBe('plain');
  });

  it('unknown format keys fall back to CSV', () => {
    expect(formatFor('nope')).toBe(FORMATS.csv);
    expect(formatFor('text').ext).toBe('txt');
  });

  it('recipients: emails are checked, phone numbers use the country code', () => {
    const org = { settings: {} };
    expect(normalizeRecipient('email', 'Accounts@Example.ca ', org)).toBe('accounts@example.ca');
    expect(normalizeRecipient('email', 'not an email', org)).toBeNull();
    expect(normalizeRecipient('whatsapp', '604 555 0101', org)).toBe('16045550101');
    expect(normalizeRecipient('whatsapp', '123', org)).toBeNull();
  });
});
