'use strict';
// A second, clearly fictional company. It exists only so you (and the tests) can prove that
// one company never sees another's data. Remove it before going live: npm run db:seed:no-demo
module.exports = {
  org: { slug: 'northshore', name: 'North Shore Patrol (DEMO)', brand_color: '#0f766e', timezone: 'America/Vancouver' },
  client: { name: 'Harbour Mall (DEMO)' },
  sites: [{ name: 'NS-Secret Dock 7', address: '1 Demo Way', pay_rate: 25, bill_rate: 40 }],
  teams: ['Patrol'],
  guards: ['NS-Zed Fictional', 'NS-Yara Fictional'],
  users: [
    { email: 'admin@northshore.test', name: 'NS Admin', role: 'org_admin' },
    { email: 'officer@northshore.test', name: 'NS Officer', role: 'scheduling_officer' },
  ],
};
