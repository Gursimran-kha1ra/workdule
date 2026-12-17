'use strict';
// Default positions for a security company. Each organization gets its own editable copy.
// `code` is the stable key the roster importer maps labels onto.
module.exports = [
  { code: 'D1', name: 'Day 1', color: '#2563eb', group_name: '1st 24/7', counts_for_coverage: true, sort: 10 },
  { code: 'N1', name: 'Night 1', color: '#1e3a8a', group_name: '1st 24/7', counts_for_coverage: true, sort: 20 },
  { code: 'D2', name: 'Day 2', color: '#0891b2', group_name: '2nd 24/7', counts_for_coverage: true, sort: 30 },
  { code: 'N2', name: 'Night 2', color: '#0f766e', group_name: '2nd 24/7', counts_for_coverage: true, sort: 40 },
  { code: 'EVE', name: 'Evening additional', color: '#b45309', group_name: '2nd coverage', counts_for_coverage: true, sort: 50 },
  { code: 'OVN', name: 'Overnight', color: '#7c3aed', group_name: '3rd coverage', counts_for_coverage: true, sort: 60 },
  { code: 'DX', name: 'Day extra', color: '#4d7c0f', group_name: 'Extra', counts_for_coverage: true, sort: 70 },
  { code: 'SHOW', name: 'Show call', color: '#db2777', group_name: 'Events', counts_for_coverage: false, sort: 80 },
  { code: 'SHOW_SUP', name: 'Show call – supervisor', color: '#be123c', group_name: 'Events', counts_for_coverage: false, sort: 85 },
];
