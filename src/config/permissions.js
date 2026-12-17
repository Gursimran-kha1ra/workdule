'use strict';
// The single permission map. Routes, buttons, form fields, menus and dashboards all read it through can().
// Add a permission here; never check role names anywhere else in the code.
// These are the DEFAULT roles. Each company can adjust built-in roles and add its own on the
// Roles page (services/roles.js), and every permission belongs to a module (src/modules) that
// Noorix Labs can switch off per company.
//
// Office roles by job (agreed with the owner, 17 Dec 2026):
//   Owner            everything (key holder), including company settings
//   Admin            everything except company settings
//   Account manager  clients, sites, client requirements, billing AND pay rates (they set them up)
//   Scheduler        builds and fills the schedule (incl. one-click drafts from requirements),
//                    keeps People current, approves hours; never sees rates; no logins, clients or sites
//   Payroll          hours and pay: own dashboard, Payroll tab, reads Time clock and rates,
//                    "Ask to verify" a shift's hours (the scheduler approves; payroll pays)
//   Supervisor       their own sites only (record rules in policy/index.js); guard phone pages
const OWNER = ['org_owner'];
const OWNER_ADMIN = ['org_owner', 'org_admin'];
const ACCOUNTS = [...OWNER_ADMIN, 'account_manager'];
const SCHEDULING = [...OWNER_ADMIN, 'scheduling_officer'];
const PAYROLL = [...OWNER_ADMIN, 'payroll'];
const OFFICE = [...OWNER_ADMIN, 'account_manager', 'scheduling_officer', 'payroll'];
const OFFICE_AND_SUPERVISOR = [...OFFICE, 'supervisor'];

module.exports = Object.freeze({
  // platform
  'platform.orgs.view': ['platform_owner'],
  'platform.orgs.manage': ['platform_owner'], // Noorix Labs: create companies, plans, module switches, suspend

  // organization: seeing
  'dashboard.view': OFFICE_AND_SUPERVISOR,
  'schedule.view': OFFICE_AND_SUPERVISOR,
  'coverage.view': OFFICE_AND_SUPERVISOR,
  'requirements.view': OFFICE_AND_SUPERVISOR,
  'clients.view': OFFICE_AND_SUPERVISOR,
  'sites.view': OFFICE_AND_SUPERVISOR,
  'guards.view': OFFICE_AND_SUPERVISOR,

  // scheduling
  'shifts.edit': [...SCHEDULING, 'supervisor'], // supervisors: own sites only (record rule)
  'shifts.publish': [...SCHEDULING, 'supervisor'], // supervisors publish their own sites' drafts only
  'shifts.generate': SCHEDULING, // one click: draft shifts from client requirements
  'guards.manage': SCHEDULING, // People: names, phones, licences
  'availability.view': OFFICE_AND_SUPERVISOR,
  'availability.manage': SCHEDULING, // enter "can't work" for a guard
  'requests.decide': [...SCHEDULING, 'supervisor'], // open shifts; supervisors: own sites (record rule)
  'messages.view': [...SCHEDULING, 'payroll'],

  // clients and money
  'clients.manage': ACCOUNTS,
  'sites.manage': ACCOUNTS,
  'requirements.manage': ACCOUNTS,
  'rates.view': [...ACCOUNTS, 'payroll'], // billing and pay rates; schedulers and supervisors never see them
  'rates.edit': ACCOUNTS,

  // hours and payroll
  'timeclock.view': [...SCHEDULING, 'payroll', 'supervisor'],
  'timeclock.approve': [...SCHEDULING, 'supervisor'], // supervisors: own sites (record rule)
  'hours.query': PAYROLL, // "Ask to verify" a shift's hours
  'hours.answer': [...SCHEDULING, 'supervisor'], // answer payroll's questions (supervisors: own sites)
  'payroll.view': PAYROLL,

  // company administration
  'positions.manage': OWNER_ADMIN,
  'teams.manage': OWNER_ADMIN,
  'users.manage': OWNER_ADMIN, // a company can also give this to its own "HR" role (Roles page)
  'roles.manage': OWNER_ADMIN, // create custom roles; nobody can give more than they have
  'settings.manage': OWNER,

  // guard self-service (phone)
  'me.view': ['guard', 'supervisor'],
  'me.clock': ['guard', 'supervisor'],
  'me.openShifts': ['guard', 'supervisor'],
  'me.availability': ['guard', 'supervisor'],
});
