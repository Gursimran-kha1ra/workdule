'use strict';
module.exports = {
  key: 'open_shifts', label: 'Open shifts', plan: 'basic',
  description: 'Guards see open shifts and take or request them; the office confirms.',
  perms: {
    'requests.decide': 'Decide open-shift requests and pick-ups',
    'me.openShifts': 'See and take open shifts (guard)',
  },
};
