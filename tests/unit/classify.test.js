import { describe, it, expect } from 'vitest';
const { classify, normalizeGuardName } = require('../../src/services/rosterImport/classify');
const rules = require('../../db/seed-data/import-rules.default');

const code = (label, start = '06:00') => classify(label, start, rules).code;

describe('roster label mapping (labels taken from the real roster files)', () => {
  it.each([
    ['Day 1', 'D1'], ['Day 1 (cont.)', 'D1'], ['Day 2', 'D2'], ['Night 1', 'N1'], ['Night 2', 'N2'],
    ['Coverage 1 - Day', 'D1'], ['coverage 1 day', 'D1'], ['Coverage 2 - Day', 'D2'], ['Coverage 2 - Night', 'N2'],
    ['Gate 1 - Day (additional)', 'D2'], ['Evening (additional)', 'EVE'], ['Gate 1 - Evening (additional)', 'EVE'],
    ['Coverage additional', 'EVE'], ['evening ', 'EVE'], ['Overnight', 'OVN'], ['Overnight (early)', 'OVN'],
    ['Overnight-gate3 ', 'OVN'], ['Coverage 3 - Overnight', 'OVN'], ['Gate 1 - Overnight (additional)', 'OVN'],
    ['Day (extra)', 'DX'], ['Day (short)', 'DX'], ['EVENT ', 'SHOW'], ['Event - Show (post 3)', 'SHOW'],
    ['Evening show call ', 'SHOW'], ['Eveningshow call', 'SHOW'], ['Gate 1 - Show call-Guard', 'SHOW'], ['MAIIN- Show call', 'SHOW'],
    ['Show - supervisor', 'SHOW_SUP'], ['Show call - supervisor', 'SHOW_SUP'], ['Gate 1 - Show call- supervisor', 'SHOW_SUP'],
    ['Site (pre-show)', 'D1'],
  ])('%s -> %s', (label, expected) => expect(code(label)).toBe(expected));

  it('generic Day / Night / Gate 1 rows are left for numbering', () => {
    expect(classify('Day', '06:00', rules)).toMatchObject({ code: null, slot: 'day' });
    expect(classify('Night', '18:00', rules)).toMatchObject({ code: null, slot: 'night' });
    expect(classify('Gate 1 - Night', '18:00', rules)).toMatchObject({ code: null, slot: 'night' });
  });
  it('"Coverage 2" with no day/night word uses the start time', () => {
    expect(code('Coverage 2', '18:00')).toBe('N2');
    expect(code('Coverage 2', '06:00')).toBe('D2');
  });
});

describe('guard names', () => {
  const aliases = { karanveer: 'Karnveer', preeti: 'Jaspreet' };
  it('trims, capitalises, applies aliases, and treats placeholders as open', () => {
    expect(normalizeGuardName('Amandeep Kaur ', rules, aliases)).toBe('Amandeep Kaur');
    expect(normalizeGuardName('arman', rules, aliases)).toBe('Arman');
    expect(normalizeGuardName('Karanveer', rules, aliases)).toBe('Karnveer');
    expect(normalizeGuardName('short ', rules, aliases)).toBe(null);
    expect(normalizeGuardName(null, rules, aliases)).toBe(null);
  });
});
