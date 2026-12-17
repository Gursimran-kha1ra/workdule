// BC overtime estimate (gov.bc.ca "Overtime pay"): 1.5x over 8 h/day up to 12 h, 2x over 12 h/day,
// 1.5x over 40 h/week (Sunday-Saturday) counting only the first 8 h of each day.
import { describe, it, expect } from 'vitest';
const { allocate, weekStart } = require('../../src/services/overtime');

const S = (key, date, hours, startHour = 6) => ({ key, date, hours, start: Date.parse(`${date}T${String(startHour).padStart(2, '0')}:00:00Z`) });
const r2 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 100) / 100]));

describe('overtime estimate (BC defaults)', () => {
  it('daily: a 13 h shift is 8 regular, 4 at 1.5x, 1 at 2x', () => {
    expect(r2(allocate([S('a', '2026-12-08', 13)]).get('a'))).toEqual({ regular: 8, ot15: 4, ot2: 1 });
  });

  it('daily: two shifts on the same day add up (site shift + show call)', () => {
    const m = allocate([S('site', '2026-12-09', 9, 6), S('show', '2026-12-09', 5, 16)]);
    expect(r2(m.get('site'))).toEqual({ regular: 8, ot15: 1, ot2: 0 });
    expect(r2(m.get('show'))).toEqual({ regular: 0, ot15: 3, ot2: 2 });
  });

  it('a shift that crosses midnight counts on the day it starts', () => {
    const m = allocate([S('night', '2026-12-08', 13.75, 18), S('next', '2026-12-09', 6, 18)]);
    expect(r2(m.get('night'))).toEqual({ regular: 8, ot15: 4, ot2: 1.75 });
    expect(r2(m.get('next'))).toEqual({ regular: 6, ot15: 0, ot2: 0 });
  });

  it('weekly: six 8 h days Sun-Fri is 40 regular + 8 at 1.5x (gov.bc.ca example pattern)', () => {
    const days = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']; // Sun..Fri
    const m = allocate(days.map((d, i) => S(`d${i}`, d, 8)));
    const sum = [...m.values()].reduce((a, x) => ({ regular: a.regular + x.regular, ot15: a.ot15 + x.ot15, ot2: a.ot2 + x.ot2 }), { regular: 0, ot15: 0, ot2: 0 });
    expect(r2(sum)).toEqual({ regular: 40, ot15: 8, ot2: 0 });
    expect(r2(m.get('d5'))).toEqual({ regular: 0, ot15: 8, ot2: 0 });
  });

  it('weekly: only the first 8 h of each day count toward 40 h', () => {
    // 4 x 12 h days = 32 h toward the week (8 each), so no weekly overtime; daily OT only.
    const m = allocate(['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'].map((d, i) => S(`d${i}`, d, 12)));
    const ot = [...m.values()].reduce((a, x) => a + x.ot15, 0);
    expect(ot).toBe(16);
  });

  it('gov.bc.ca example 1: 8, 10, 6, 13 h gives 6 h at 1.5x and 1 h at 2x', () => {
    const m = allocate([S('mon', '2026-12-07', 8), S('tue', '2026-12-08', 10), S('wed', '2026-12-09', 6), S('thu', '2026-12-10', 13)]);
    const v = [...m.values()];
    expect(v.reduce((a, x) => a + x.ot15, 0)).toBe(6);
    expect(v.reduce((a, x) => a + x.ot2, 0)).toBe(1);
  });

  it('hours always add up, and the week starts on Sunday', () => {
    const m = allocate([S('x', '2026-12-12', 17.5)]);
    const x = m.get('x');
    expect(x.regular + x.ot15 + x.ot2).toBeCloseTo(17.5);
    expect(weekStart('2026-12-12', 0)).toBe('2026-12-06'); // Sat -> previous Sunday
    expect(weekStart('2026-12-06', 0)).toBe('2026-12-06');
  });

  it('rules come from settings (another province or an agreement)', () => {
    expect(r2(allocate([S('a', '2026-12-08', 11)], { dailyRegular: 10, dailyDouble: 100 }).get('a'))).toEqual({ regular: 10, ot15: 1, ot2: 0 });
  });
});
