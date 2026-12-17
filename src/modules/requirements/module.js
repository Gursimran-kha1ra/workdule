'use strict';
module.exports = {
  key: 'requirements', label: 'Client requirements and coverage', plan: 'basic',
  description: 'How many guards each site needs, coverage gaps, and one-click draft shifts.',
  perms: {
    'coverage.view': 'See coverage',
    'requirements.view': 'See client requirements',
    'requirements.manage': 'Add and edit client requirements',
    'shifts.generate': 'Draft shifts from requirements',
  },
};
