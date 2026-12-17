// Figures from the real Trans World rosters (HANDOVER.md). Read through the restricted app role.
import { describe, it, expect, afterAll } from 'vitest';
const m = require('../../src/models');
const { scheduledHours, payHours } = require('../../src/services/hours');
const { cycleFor } = require('../../src/services/payCycles');
const { owner } = require('../helpers/db');

let org;
const tw = async () => (org ??= await m.organizations.findBySlug('transworld'));
afterAll(() => owner.destroy());

describe('Trans World seed', () => {
  it('Dec 21-27 import: 57 shifts, 482 h, 16 open posts', async () => {
    const o = await tw();
    const shifts = await m.shifts.forOrg(o.id).between('2026-12-21', '2026-12-27');
    expect(shifts).toHaveLength(57);
    expect(shifts.reduce((a, s) => a + scheduledHours(s, o.timezone), 0)).toBeCloseTo(482, 6);
    expect(shifts.filter((s) => !s.guard_id)).toHaveLength(16);
  });

  it('Gurpreet, November 2026: 109.08 h + 59.42 h = 168.50 h with agreed sign-out times', async () => {
    const o = await tw();
    const g = await m.guards.forOrg(o.id).findByName('Gurpreet');
    const shifts = (await m.shifts.forOrg(o.id).between('2026-11-01', '2026-11-30')).filter((s) => s.guard_id === g.id);
    const byCycle = {};
    for (const s of shifts) {
      const c = cycleFor(s.date, o.pay_cycle).start;
      byCycle[c] = (byCycle[c] || 0) + payHours(s, o.timezone);
    }
    expect(Math.round(byCycle['2026-11-01'] * 100) / 100).toBe(109.08);
    expect(Math.round(byCycle['2026-11-16'] * 100) / 100).toBe(59.42);
    expect(Math.round((byCycle['2026-11-01'] + byCycle['2026-11-16']) * 100) / 100).toBe(168.5);
  });

  it('keeps the original roster label and maps every row to a position', async () => {
    const o = await tw();
    const shifts = await m.shifts.forOrg(o.id).between('2026-11-01', '2026-12-31');
    expect(shifts.length).toBe(190 + 35 + 77 + 57);
    expect(shifts.every((s) => s.position_code)).toBe(true);
    expect(shifts.some((s) => s.label_original === 'Gate 1 - Night')).toBe(true);
  });
});
