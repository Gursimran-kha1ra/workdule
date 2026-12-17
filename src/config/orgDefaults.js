'use strict';
// Defaults every organization starts with. An org overrides any key in organizations.settings.
// Nothing here is Trans World specific except as a sensible default for security companies.
const DEFAULTS = Object.freeze({
  weekStartsOn: 1, // Monday
  defaultCountryCode: '1', // phone numbers without a country code (Canada/US)
  messaging: { channel: 'walink' }, // Phase 2 adds 'whatsapp' (org's own WhatsApp Business number)
  scheduleMessage: {
    header: '{org} - schedule update for {name}',
    changedTitle: 'Your new or changed shifts:',
    removedTitle: 'No longer on your schedule:',
    footer: 'Reply if you cannot make a shift.',
  },
  // Manager coverage summary (handover format). format: names | span | times
  summaryLines: [
    { label: '24/7 coverage', codes: ['D1', 'N1'], format: 'names' },
    { label: '2nd 24/7 coverage', codes: ['D2', 'N2'], format: 'span' },
    { label: '2nd additional coverage', codes: ['EVE'], format: 'times' },
    { label: 'Overnight', codes: ['OVN'], format: 'names' },
    { label: 'Day extra', codes: ['DX'], format: 'times' },
  ],
  defaultShift: { start: '06:00', end: '18:00', break_min: 0 },
  mfaRequiredRoles: ['org_owner', 'org_admin', 'account_manager', 'payroll'], // platform staff always need it (when TWO_STEP=required)
  timeclock: { clockInEarlyMin: 30, lateGraceMin: 5, earlyLeaveGraceMin: 5, missedAlertMin: 15 },
  // Open shifts: 'take' = guards take them at once (checks still run; office confirms or unassigns),
  // 'request' = guards ask and the office chooses.
  openShifts: { mode: 'take' },
  guardShiftsWeeks: 4, // how far ahead guards see their shifts and open shifts
  // Site address search: results limited to these countries (ISO codes, comma-separated).
  // Results near the org's existing sites rank first automatically.
  addressSearch: { countryCodes: 'ca' },
  // Overtime ESTIMATE rules (services/overtime.js). Default: BC Employment Standards.
  // weekStartsOn: 0 = Sunday (BC's overtime week is Sunday-Saturday, separate from the schedule week).
  overtime: { dailyRegular: 8, dailyDouble: 12, weeklyRegular: 40, weekStartsOn: 0 },
  // Payroll tab, per organization:
  //   module 'hours' (default): each guard's hours per pay cycle, sent as WhatsApp text messages
  //                             (guards, and optionally an hours summary to the owner). No pay amounts.
  //   module 'full':  adds the payroll module: BC overtime and gross pay estimates, pay summary
  //                   to the owner. Built and tested, switched off until an organization needs it.
  payroll: { module: 'hours', ownerPhone: '', ownerName: '', exportFormat: 'csv' }, // exportFormat: csv | text (see adapters/payrollExport)
  hoursMessage: { // one per guard per cycle (handover format)
    header: 'Pay cycle {start} to {end} - {name}',
    footer: 'Please reply if anything is wrong. - {org}',
  },

});

/** Org settings merged over the defaults (one level deep for objects). */
function orgSettings(org) {
  const s = org?.settings || {};
  const out = { ...DEFAULTS };
  for (const [k, v] of Object.entries(s)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && DEFAULTS[k] && typeof DEFAULTS[k] === 'object' && !Array.isArray(DEFAULTS[k])
      ? { ...DEFAULTS[k], ...v } : v;
  }
  return out;
}

module.exports = { DEFAULTS, orgSettings };
