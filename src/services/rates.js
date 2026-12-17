'use strict';
// Pay-rate rule: a manual override wins; otherwise the higher of the site's pay rate and the
// guard's rate on the shift date. The result is frozen onto the shift when it is published (Phase 1).

/** Guard's rate on a date from their history [{ rate, effective_from }]. */
function guardRateOn(history, date) {
  let best = null;
  for (const r of history || []) {
    if (r.effective_from <= date && (!best || r.effective_from > best.effective_from)) best = r;
  }
  return best ? Number(best.rate) : null;
}

/** @returns {{ rate: number|null, source: 'override'|'guard'|'site'|'none' }} */
function effectiveRate({ override, siteRate, guardRate }) {
  if (override != null) return { rate: Number(override), source: 'override' };
  const s = siteRate == null ? null : Number(siteRate);
  const g = guardRate == null ? null : Number(guardRate);
  if (s == null && g == null) return { rate: null, source: 'none' };
  if (g != null && (s == null || g > s)) return { rate: g, source: 'guard' };
  return { rate: s, source: 'site' };
}

module.exports = { guardRateOn, effectiveRate };
