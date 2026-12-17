'use strict';
// Plans: which modules a company gets by default. Noorix Labs can switch single modules on or off
// per company on top of the plan (organizations.modules). Prices live with billing (later).
const { MODULES } = require('../modules');

const PLANS = Object.freeze({
  basic: { key: 'basic', label: 'Basic', modules: MODULES.filter((m) => m.plan === 'basic').map((m) => m.key) },
  premium: { key: 'premium', label: 'Premium', modules: MODULES.map((m) => m.key) },
});
module.exports = { PLANS, planOf: (key) => PLANS[key] || PLANS.basic };
