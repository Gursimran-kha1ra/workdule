'use strict';
// Which modules are on for a company: its plan, plus Noorix Labs' per-company switches
// (organizations.modules = { key: true|false }). Core modules are always on.
const { MODULES, byKey, permModule } = require('../modules');
const { planOf } = require('../config/plans');

function enabledModules(org) {
  if (!org) return new Set(MODULES.map((m) => m.key)); // platform pages: no company to switch
  const on = new Set(planOf(org.plan).modules);
  for (const [k, v] of Object.entries(org.modules || {})) {
    if (!byKey[k]) continue;
    if (v === true) on.add(k); else if (v === false) on.delete(k);
  }
  for (const m of MODULES) if (m.core) on.add(m.key);
  // A module whose requirement is off is off too.
  for (const m of MODULES) if ((m.requires || []).some((r) => !on.has(r))) on.delete(m.key);
  return on;
}

/** Permissions not owned by any module (platform.*) are never blocked by modules. */
const permAllowed = (modules, perm) => !permModule[perm] || modules.has(permModule[perm]);
const isOn = (org, key) => enabledModules(org).has(key);

module.exports = { enabledModules, permAllowed, isOn };
