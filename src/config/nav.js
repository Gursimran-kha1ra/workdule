'use strict';
// Top navigation, built per user from the permission map. Adding a page = adding one line.
// Only pages that exist are listed; Paystubs and Reports are added when built.
module.exports = Object.freeze([
  { href: '/dashboard', icon: 'grid-1x2', label: 'Dashboard', perm: 'dashboard.view' },
  { href: '/schedule', icon: 'calendar3', label: 'Schedule', perm: 'schedule.view' },
  { href: '/coverage', icon: 'shield-check', label: 'Coverage', perm: 'coverage.view' },
  { href: '/requirements', icon: 'list-check', label: 'Requirements', perm: 'requirements.manage' },
  { href: '/timeclock', icon: 'clock-history', label: 'Time clock', perm: 'timeclock.view', badge: 'timeclock' },
  { href: '/requests', icon: 'hand-index', label: 'Open shifts', perm: 'requests.decide', badge: 'requests' },
  { href: '/payroll', icon: 'cash-stack', label: 'Payroll', perm: 'payroll.view' },
  { href: '/sites', icon: 'geo-alt', label: 'Sites', perm: 'sites.view' },
  { href: '/clients', icon: 'building', label: 'Clients', perm: 'clients.view' },
  { href: '/guards', icon: 'people', label: 'People', perm: 'guards.view' },
  { href: '/positions', icon: 'tags', label: 'Positions', perm: 'positions.manage' },
  { href: '/teams', icon: 'diagram-3', label: 'Teams', perm: 'teams.manage' },
  { href: '/users', icon: 'person-lock', label: 'Users', perm: 'users.manage' },
  { href: '/roles', icon: 'shield-lock', label: 'Roles', perm: 'roles.manage' },
  { href: '/messages', icon: 'chat-dots', label: 'Messages', perm: 'messages.view' },
  { href: '/me', icon: 'phone', label: 'My shifts', perm: 'me.view' },
  { href: '/platform/orgs', icon: 'buildings', label: 'Companies', perm: 'platform.orgs.view' },
  { href: '/platform/plans', icon: 'boxes', label: 'Plans and modules', perm: 'platform.orgs.view' },
]);
