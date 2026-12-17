'use strict';
// Module registry. A module is a folder with module.js:
//   { key, label, description, plan: 'basic'|'premium', core?: true, requires?: [keys],
//     perms: { 'perm.key': 'label' }, routes?(router, helpers) }
// Adding a feature = adding a folder. A module that is switched off for a company makes can()
// answer "no" for every permission it owns, so its menus, buttons, routes and dashboard cards
// disappear together, and nothing else changes. Switching off never deletes data.
const fs = require('node:fs');
const path = require('node:path');

const MODULES = fs.readdirSync(__dirname, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(__dirname, d.name, 'module.js')))
  .map((d) => require(path.join(__dirname, d.name, 'module.js')))
  .sort((a, b) => (a.core ? -1 : b.core ? 1 : a.label.localeCompare(b.label)));

const byKey = Object.fromEntries(MODULES.map((m) => [m.key, m]));
const permModule = {};
for (const m of MODULES) {
  for (const p of Object.keys(m.perms)) {
    if (permModule[p]) throw new Error(`Permission "${p}" is claimed by modules ${permModule[p]} and ${m.key}`);
    permModule[p] = m.key;
  }
  for (const r of m.requires || []) if (!byKey[r]) throw new Error(`Module ${m.key} requires unknown module ${r}`);
}
const permLabel = (p) => byKey[permModule[p]]?.perms[p] ?? p;

module.exports = { MODULES, byKey, permModule, permLabel };
