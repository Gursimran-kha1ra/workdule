'use strict';
module.exports = {
  key: 'availability', label: "Can't work (availability)", plan: 'basic',
  description: 'Guards and the office record days and times a guard cannot work.',
  perms: {
    'availability.view': 'See availability',
    'availability.manage': 'Enter availability for a guard',
    'me.availability': 'Enter own availability (guard)',
  },
};
