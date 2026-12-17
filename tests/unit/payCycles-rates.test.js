import { describe, it, expect } from 'vitest';
const { cycleFor } = require('../../src/services/payCycles');
const { effectiveRate, guardRateOn } = require('../../src/services/rates');

describe('pay cycles', () => {
  it('semi-monthly: 1-15 and 16-end of month', () => {
    expect(cycleFor('2026-11-15')).toEqual({ start: '2026-11-01', end: '2026-11-15' });
    expect(cycleFor('2026-11-16')).toEqual({ start: '2026-11-16', end: '2026-11-30' });
    expect(cycleFor('2028-02-20')).toEqual({ start: '2028-02-16', end: '2028-02-29' });
  });
  it('weekly and biweekly use a fixed anchor', () => {
    expect(cycleFor('2026-12-23', 'weekly', { anchor: '2026-12-21' })).toEqual({ start: '2026-12-21', end: '2026-12-27' });
    expect(cycleFor('2026-12-20', 'biweekly', { anchor: '2026-12-21' })).toEqual({ start: '2026-12-07', end: '2026-12-20' });
  });
});

describe('pay rate rule', () => {
  it('override wins, otherwise the higher of site and guard', () => {
    expect(effectiveRate({ override: 30, siteRate: 22, guardRate: 24 })).toEqual({ rate: 30, source: 'override' });
    expect(effectiveRate({ siteRate: 22, guardRate: 24 })).toEqual({ rate: 24, source: 'guard' });
    expect(effectiveRate({ siteRate: 22, guardRate: 21 })).toEqual({ rate: 22, source: 'site' });
    expect(effectiveRate({ siteRate: 22, guardRate: 22 })).toEqual({ rate: 22, source: 'site' });
    expect(effectiveRate({ siteRate: null, guardRate: null })).toEqual({ rate: null, source: 'none' });
  });
  it('uses the guard rate in force on the shift date', () => {
    const h = [{ rate: 20, effective_from: '2026-01-01' }, { rate: 22, effective_from: '2026-12-01' }];
    expect(guardRateOn(h, '2026-11-30')).toBe(20);
    expect(guardRateOn(h, '2026-12-01')).toBe(22);
    expect(guardRateOn(h, '2025-12-31')).toBe(null);
  });
});
