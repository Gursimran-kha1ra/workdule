import { describe, it, expect } from 'vitest';
const { scheduledHours, payHours } = require('../../src/services/hours');
const { longStretchShiftIds } = require('../../src/services/checks');
const { localToEpoch } = require('../../src/utils/time');

const TZ = 'America/Vancouver';
const s = (o) => ({ id: 'x', status: 'published', break_min: 0, ...o });

describe('hours', () => {
  it('end at or before start means next day', () => {
    expect(scheduledHours(s({ date: '2026-12-21', start_time: '18:00', end_time: '06:00' }), TZ)).toBe(12);
    expect(scheduledHours(s({ date: '2026-12-21', start_time: '23:00', end_time: '07:00' }), TZ)).toBe(8);
    expect(scheduledHours(s({ date: '2026-12-21', start_time: '06:00', end_time: '06:00' }), TZ)).toBe(24);
  });
  it('subtracts unpaid break minutes', () => {
    expect(scheduledHours(s({ date: '2026-12-21', start_time: '06:00', end_time: '18:00', break_min: 30 }), TZ)).toBe(11.5);
  });
  it('counts real hours across daylight-saving changes (Los Angeles still changes clocks)', () => {
    const LA = 'America/Los_Angeles';
    // Clocks go back 2026-11-01 02:00 -> that night is one hour longer
    expect(scheduledHours(s({ date: '2026-10-31', start_time: '20:00', end_time: '08:00' }), LA)).toBe(13);
    // Clocks go forward 2027-03-14 02:00 -> one hour shorter
    expect(scheduledHours(s({ date: '2027-03-13', start_time: '20:00', end_time: '08:00' }), LA)).toBe(11);
  });
  it('BC stayed on UTC-7 after March 8, 2026 (no fall-back on Nov 1, 2026)', () => {
    // If this fails, the Node.js install has timezone data older than 2026 and would pay
    // BC night shifts wrong. Update Node.js 22 to the latest 22.x release.
    expect(scheduledHours(s({ date: '2026-10-31', start_time: '20:00', end_time: '08:00' }), TZ)).toBe(12);
    expect(new Date(localToEpoch('2026-12-21', '12:00', TZ)).toISOString()).toBe('2026-12-21T19:00:00.000Z');
  });
  it('approved actual times win over scheduled times', () => {
    const shift = s({ date: '2026-11-15', start_time: '18:00', end_time: '07:00' });
    const out = localToEpoch('2026-11-16', '08:30', TZ);
    expect(payHours({ ...shift, clock_out: new Date(out), approved_at: new Date() }, TZ)).toBe(14.5);
    // not approved yet -> scheduled
    expect(payHours({ ...shift, clock_out: new Date(out), approved_at: null }, TZ)).toBe(13);
  });
  it('no-show and cancelled pay 0 h', () => {
    const shift = s({ date: '2026-12-21', start_time: '06:00', end_time: '18:00' });
    expect(payHours({ ...shift, no_show: true }, TZ)).toBe(0);
    expect(payHours({ ...shift, status: 'cancelled' }, TZ)).toBe(0);
  });
});

describe('long stretches', () => {
  it('joins shifts less than 30 min apart (site shift + show call) and flags over 12 h', () => {
    const shifts = [
      s({ id: 'a', guard_id: 'g', date: '2026-12-23', start_time: '06:00', end_time: '17:30' }),
      s({ id: 'b', guard_id: 'g', date: '2026-12-23', start_time: '17:30', end_time: '22:15' }),
      s({ id: 'c', guard_id: 'h', date: '2026-12-23', start_time: '06:00', end_time: '18:00' }),
      s({ id: 'd', guard_id: 'h', date: '2026-12-23', start_time: '18:31', end_time: '20:00' }), // 31 min gap
    ];
    const ids = longStretchShiftIds(shifts, TZ);
    expect([...ids].sort()).toEqual(['a', 'b']);
  });
});
