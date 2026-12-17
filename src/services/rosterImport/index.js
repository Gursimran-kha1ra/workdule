'use strict';
// Roster import: Excel rows -> shifts for one organization.
//  - Labels map to position codes through rule data (classify.js).
//  - Generic Day / Night rows are numbered 1 and 2 per date and site, in sheet order; a second
//    Night row is Night 2 only on days with a Day 2 (else Evening additional / Overnight).
//  - The original label is kept on the shift.
//  - Identical rows inside one file are all kept (e.g. six open show-call posts);
//    only rows already in the database are skipped as duplicates.
//  - Missing sites and guards are created (guards via name aliases).
const path = require('node:path');
const { withOrg } = require('../../db/tenant');
const { readRoster } = require('./readWorkbook');
const { classify, normalizeGuardName } = require('./classify');

const keyOf = (r) => [r.date, r.site_id, r.start_time.slice(0, 5), r.end_time.slice(0, 5), r.guard_id || '', r.position_id].join('|');

/**
 * @param {object} p
 * @param {object} p.org          organization row (needs id, settings)
 * @param {string} p.file         path to .xlsx
 * @param {string} [p.from]       YYYY-MM-DD inclusive
 * @param {string} [p.to]         YYYY-MM-DD inclusive
 * @param {string} p.clientName   client for any new site
 * @param {string} [p.defaultSite]
 * @param {string} [p.status]     status for new shifts ('published' for past rosters)
 * @param {object} p.rules        import rules (org settings or defaults)
 * @param {object} [p.aliases]    lower-case name -> canonical name
 * @param {object} [p.trx]        existing tenant transaction
 */
async function importRoster(p) {
  const rows = (await readRoster(p.file)).filter((r) => (!p.from || r.date >= p.from) && (!p.to || r.date <= p.to));
  const run = (fn) => (p.trx ? fn(p.trx) : withOrg(p.org.id, fn));

  return run(async (t) => {
    const orgId = p.org.id;
    const stats = { file: path.basename(p.file), rows: rows.length, added: 0, skippedDuplicates: 0, guardsCreated: [], sitesCreated: [], hours: 0, open: 0, unmapped: [] };

    const positions = Object.fromEntries((await t('positions').where({ org_id: orgId })).map((x) => [x.code, x]));
    let client = await t('clients').where({ org_id: orgId }).whereRaw('lower(name) = lower(?)', [p.clientName]).first();
    if (!client) [client] = await t('clients').insert({ org_id: orgId, name: p.clientName }).returning('*');

    const siteCache = new Map();
    const getSite = async (name) => {
      const k = name.toLowerCase();
      if (siteCache.has(k)) return siteCache.get(k);
      let s = await t('sites').where({ org_id: orgId }).whereRaw('lower(name) = lower(?)', [name]).first();
      if (!s) { [s] = await t('sites').insert({ org_id: orgId, client_id: client.id, name }).returning('*'); stats.sitesCreated.push(name); }
      siteCache.set(k, s);
      return s;
    };
    const guardCache = new Map();
    const getGuard = async (name) => {
      if (!name) return null;
      const k = name.toLowerCase();
      if (guardCache.has(k)) return guardCache.get(k);
      let g = await t('guards').where({ org_id: orgId }).whereRaw('lower(name) = lower(?)', [name]).first();
      if (!g) { [g] = await t('guards').insert({ org_id: orgId, name }).returning('*'); stats.guardsCreated.push(name); }
      guardCache.set(k, g);
      return g;
    };

    // Existing shifts in the date range, as a multiset of keys, for duplicate detection.
    const dates = rows.map((r) => r.date).sort();
    const existing = new Map();
    if (dates.length) {
      const prior = await t('shifts').where({ org_id: orgId }).whereBetween('date', [dates[0], dates.at(-1)])
        .select('date', 'site_id', 'start_time', 'end_time', 'guard_id', 'position_id');
      for (const r of prior) existing.set(keyOf(r), (existing.get(keyOf(r)) || 0) + 1);
    }

    // Pass 1: classify. Generic Day/Night rows are numbered afterwards, per date and site.
    const classified = [];
    for (const r of rows) {
      const site = await getSite(r.site || p.defaultSite || 'Main Site');
      const c = classify(r.label, r.start, p.rules);
      classified.push({ r, site, code: c.code, slot: c.slot });
    }
    // Pass 2: number generic rows. Days first (Day 1, Day 2), so nights know whether a Day 2 exists.
    const groupKey = (x) => `${x.r.date}|${x.site.id}`;
    const has = (key, code) => classified.some((x) => groupKey(x) === key && x.code === code);
    for (const slot of ['day', 'night']) {
      const counters = new Map();
      for (const x of classified) {
        if (x.code || x.slot !== slot) continue;
        const key = groupKey(x);
        const n = (counters.get(key) || 0) + 1;
        counters.set(key, n);
        if (n === 1) { x.code = p.rules.slots[slot][1]; continue; }
        const sn = p.rules.secondNight;
        if (slot === 'night' && sn && !has(key, p.rules.slots.day[2])) {
          const startHour = Number(x.r.start.split(':')[0]);
          x.code = startHour >= sn.overnightFromHour ? sn.overnightCode : sn.withoutDay2;
        } else {
          x.code = p.rules.slots[slot][2];
        }
      }
    }

    const toInsert = [];
    for (const { r, site, code } of classified) {
      const position = positions[code];
      if (!position) { stats.unmapped.push(`${r.rowNo}: "${r.label}" -> ${code}`); continue; }
      const guard = await getGuard(normalizeGuardName(r.guard, p.rules, p.aliases));
      const row = {
        org_id: orgId, site_id: site.id, position_id: position.id, guard_id: guard?.id ?? null,
        date: r.date, start_time: r.start, end_time: r.end, status: p.status || 'draft',
        published_at: p.status === 'published' ? t.fn.now() : null,
        label_original: r.label || null, source: `import:${stats.file}`,
        description: position.counts_for_coverage ? null : 'Show call',
      };
      const k = keyOf(row);
      if (existing.get(k) > 0) { existing.set(k, existing.get(k) - 1); stats.skippedDuplicates += 1; continue; }
      toInsert.push(row);
    }
    for (let i = 0; i < toInsert.length; i += 200) await t('shifts').insert(toInsert.slice(i, i + 200));
    stats.added = toInsert.length;
    stats.open = toInsert.filter((x) => !x.guard_id).length;
    return stats;
  });
}

module.exports = { importRoster };
