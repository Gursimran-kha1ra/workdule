'use strict';
module.exports = {
  key: 'payroll', label: 'Payroll hours', plan: 'basic',
  description: 'Pay-cycle hours, overtime estimate and the WhatsApp hours messages. (Full pay mode is a company setting.)',
  perms: {
    'payroll.view': 'See payroll and prepare hours messages',
  },
};
