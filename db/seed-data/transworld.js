'use strict';
// Trans World Security: organization #1, seeded from the real roster files in /data.
module.exports = {
  org: {
    slug: 'transworld',
    name: 'Trans World Security',
    brand_color: '#1f3864',
    timezone: 'America/Vancouver',
    pay_cycle: 'semi_monthly',
    payroll_mode: 'message_owner',
  },
  client: { name: 'Cirus' },
  sites: [
    { name: 'Main Site', address: '88 Pacific Blvd' },
    { name: 'Cirque PNE Lot', address: 'Hastings & Renfrew', active: false },
  ],
  teams: ['Site security', 'Event security', 'Supervisors'],
  // Name aliases seen in the rosters (lower-case key -> name used in Workdule).
  aliases: {
    karanveer: 'Karnveer', mani: 'Manjinder', preeti: 'Jaspreet', gursimarn: 'Gursimran', gursimarmn: 'Gursimran',
  },
  // Files and date windows. The Nov 23 - Dec 6 file overlaps the November master, so only
  // Dec 1-6 is taken from it (same plan as the Python app).
  imports: [
    { file: 'Master_Roster_Nov2026.xlsx', from: '2026-11-01', to: '2026-11-30' },
    { file: 'Main_Site_Roster_Nov23-Dec6.xlsx', from: '2026-12-01', to: '2026-12-06' },
    { file: 'Main_Site_Roster_Dec7-20.xlsx' },
    { file: 'Main_Site_Roster_Dec21-27.xlsx' },
  ],
  // Agreed sign-out times (Gurpreet, November). Stored as approved actual times.
  corrections: [
    { guard: 'Gurpreet', date: '2026-11-15', clockOut: '08:30', note: 'Sign-out time confirmed' },
    { guard: 'Gurpreet', date: '2026-11-19', clockOut: '08:40', note: 'Sign-out time confirmed' },
  ],
  // Guards who have left (from the handover). They stay for history but are inactive.
  inactiveGuards: ['Manjinder', 'Gurpreet', 'Taniya'],
  teamOf: { Gursimran: 'Supervisors' },
  // Demo logins, one per role. Passwords come from SEED_PASSWORD (or are generated).
  users: [
    { email: 'owner@transworld.test', name: 'Trans World Owner', role: 'org_owner' },
    { email: 'admin@transworld.test', name: 'Org Admin', role: 'org_admin' },
    { email: 'officer@transworld.test', name: 'Sam (Scheduling)', role: 'scheduling_officer' },
    { email: 'accounts@transworld.test', name: 'Alex (Accounts)', role: 'account_manager' },
    { email: 'payroll@transworld.test', name: 'Priya (Payroll)', role: 'payroll' },
    { email: 'supervisor@transworld.test', name: 'Gursimran (Supervisor)', role: 'supervisor', guard: 'Gursimran' },
    { email: 'diya@transworld.test', name: 'Diya', role: 'guard', guard: 'Diya' },
  ],
};
