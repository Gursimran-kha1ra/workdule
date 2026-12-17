'use strict';
// Maps a roster label ("Gate 1 - Night", "Evening (additional)", "EVENT ") onto a position code,
// using rule data (db/seed-data/import-rules.default.js or the org's own settings).

const toRegex = (m) => new RegExp(m, 'i');

/**
 * @returns {{ code: string|null, slot: 'day'|'night'|null, number: 1|2|null }}
 *   code set     -> mapped directly
 *   code null    -> generic Day/Night row; caller numbers it 1, 2 per date and site
 */
function classify(label, startTime, cfg) {
  const l = String(label || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const rule = cfg.rules.find((r) => r.match.some((m) => toRegex(m).test(l)));
  if (rule?.position) return { code: rule.position, slot: null, number: null };

  const startHour = Number(String(startTime || '0').split(':')[0]);
  let slot = rule?.slot ?? null;
  if (!slot || slot === 'byStartHour') slot = startHour >= cfg.nightStartsAtHour ? 'night' : 'day';

  let stripped = l;
  for (const p of cfg.ignoreInNumbering || []) stripped = stripped.replace(toRegex(p), ' ');
  let number = null;
  if (/2/.test(stripped) || (slot === 'day' && /additional/.test(l))) number = 2;
  else if (/1/.test(stripped)) number = 1;

  return number ? { code: cfg.slots[slot][number], slot, number } : { code: null, slot, number: null };
}

/** Normalize a guard cell: trims, applies aliases, returns null for placeholders like "open". */
function normalizeGuardName(raw, cfg, aliases = {}) {
  if (raw == null) return null;
  const n = String(raw).replace(/\s+/g, ' ').trim();
  if ((cfg.openPlaceholders || []).includes(n.toLowerCase())) return null;
  const alias = aliases[n.toLowerCase()];
  if (alias) return alias;
  return n.charAt(0).toUpperCase() + n.slice(1);
}

module.exports = { classify, normalizeGuardName };
