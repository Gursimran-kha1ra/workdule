'use strict';
module.exports = {
  key: 'timeclock', label: 'Time clock', plan: 'basic',
  description: 'Guards clock in and out at the site (GPS check); office approves hours; missed clock-in alerts.',
  perms: {
    'timeclock.view': 'See the time clock',
    'timeclock.approve': 'Approve and correct hours',
    'hours.query': 'Ask to verify a shift\'s hours',
    'hours.answer': 'Answer hours questions',
    'me.clock': 'Clock in and out (guard)',
  },
};
