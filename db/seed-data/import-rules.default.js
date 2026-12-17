'use strict';
// How roster labels map onto position codes. Checked top to bottom; first match wins.
// `position` maps directly; `slot` means "a Day or Night post that needs numbering 1 or 2".
// Stored per organization in organizations.settings.importRules, so each company can differ.
module.exports = {
  rules: [
    { match: ['supervisor'], position: 'SHOW_SUP' },
    { match: ['pre-show', 'pre show'], position: 'D1' }, // must come before "show" (Python app had this backwards)
    { match: ['show', 'event'], position: 'SHOW' },
    { match: ['overnight', 'coverage 3'], position: 'OVN' },
    { match: ['evening', '^coverage additional$'], position: 'EVE' },
    { match: ['extra', 'short'], position: 'DX' },
    { match: ['night'], slot: 'night' },
    { match: ['day', 'additional'], slot: 'day' },
    { match: ['^coverage 2'], slot: 'byStartHour' },
  ],
  slots: { day: { 1: 'D1', 2: 'D2' }, night: { 1: 'N1', 2: 'N2' } },
  nightStartsAtHour: 12, // for labels with no day/night word: starts at/after noon = night
  // A generic second "Night" row is only Night 2 when the same day has a Day 2 (2nd 24/7 coverage).
  // Otherwise it is the evening additional, or the overnight if it starts at/after overnightFromHour.
  secondNight: { withoutDay2: 'EVE', overnightFromHour: 23, overnightCode: 'OVN' },
  ignoreInNumbering: ['gate \\d+'], // "Gate 1 - Day" is not "Day 1"
  // Guard cell values that mean "nobody assigned".
  openPlaceholders: ['', 'none', 'open', 'tbd', '?', 'short', '-'],
};
