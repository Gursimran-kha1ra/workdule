'use strict';
// Always on for every company: the schedule, people, clients and sites, users and roles.
module.exports = {
  key: 'core', label: 'Core scheduling', plan: 'basic', core: true,
  description: 'Schedule, shifts, sites, clients, people, users and roles. Always on.',
  perms: {
    'dashboard.view': 'See the dashboard',
    'schedule.view': 'See the schedule',
    'shifts.edit': 'Add and edit shifts',
    'shifts.publish': 'Publish the schedule',
    'guards.view': 'See people',
    'guards.manage': 'Add and edit people',
    'clients.view': 'See clients',
    'clients.manage': 'Add and edit clients',
    'sites.view': 'See sites',
    'sites.manage': 'Add and edit sites (incl. location)',
    'rates.view': 'See billing and pay rates',
    'rates.edit': 'Change billing and pay rates',
    'messages.view': 'See guard messages (WhatsApp)',
    'positions.manage': 'Manage positions',
    'teams.manage': 'Manage teams',
    'users.manage': 'Add logins and assign roles',
    'roles.manage': 'Create and edit roles',
    'settings.manage': 'Company settings',
    'me.view': 'Guard phone pages (own shifts)',
  },
};
