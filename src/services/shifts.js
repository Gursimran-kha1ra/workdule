'use strict';
// Shift rules: validation, permission per site, checks before saving, history events.
//  - New shifts are drafts (invisible to guards until published).
//  - Editing a PUBLISHED shift applies at once and queues an announcement to the affected
//    guards (old and new), sent at the next publish.
//  - Removing a draft deletes it; removing a published shift cancels it (guard is told).
const { z } = require('zod');
const { withOrg } = require('../db/tenant');
const { can } = require('../policy');
const { HttpError, notFound } = require('../utils/errors');
const { addDays } = require('../utils/time');
const { runChecks, issuesFor } = require('./checks');
const f = require('../validators/fields');

const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/, 'Use HH:MM');
const EVENT_FIELDS = ['site_id', 'position_id', 'team_id', 'guard_id', 'date', 'start_time', 'end_time', 'break_min', 'description', 'status', 'rate_override'];

function inputSchema({ canRates }) {
  const shape = {
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
    start_time: TIME,
    end_time: TIME,
    break_min: f.int(0, 600, 0),
    site_id: f.ref(),
    position_id: f.ref(),
    guard_id: f.optRef(),
    team_id: f.optRef(),
    description: f.optText(500),
  };
  if (canRates) shape.rate_override = f.money();
  return z.object(shape);
}

const pick = (row) => Object.fromEntries(EVENT_FIELDS.map((k) => [k, row?.[k] ?? null]));
const hhmm = (t) => String(t).slice(0, 5);

/** Load what checks need around a date: shifts with names, guards. */
async function checkContext(t, orgId, from, to) {
  const shifts = await t('shifts').where('shifts.org_id', orgId).whereBetween('shifts.date', [addDays(from, -1), addDays(to, 1)])
    .join('sites', 'sites.id', 'shifts.site_id').join('positions', 'positions.id', 'shifts.position_id')
    .leftJoin('time_entries', 'time_entries.shift_id', 'shifts.id')
    .select('shifts.*', 'sites.name as site_name', 'positions.name as position_name', 'positions.counts_for_coverage',
      'time_entries.clock_in', 'time_entries.clock_out', 'time_entries.no_show', 'time_entries.approved_at');
  const guards = new Map((await t('guards').where({ org_id: orgId })).map((g) => [g.id, g]));
  const unavailable = await t('availability').where({ org_id: orgId });
  return { shifts, guards, unavailable };
}

/**
 * Create or update a shift.
 * @returns {{ ok: true, shift } | { ok: false, errors } | { ok: false, needsConfirm: true, issues }}
 */
async function saveShift({ org, user, id = null, input, confirm = false }) {
  const parsed = inputSchema({ canRates: can(user, 'rates.edit') }).safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])) };
  }
  const data = { ...parsed.data, start_time: hhmm(parsed.data.start_time), end_time: hhmm(parsed.data.end_time) };

  return withOrg(org.id, async (t) => {
    const existing = id ? await t('shifts').where({ org_id: org.id, id }).first() : null;
    if (id && !existing) throw notFound('Shift');
    if (existing?.status === 'cancelled') throw new HttpError(409, 'This shift was cancelled and can no longer be edited.');
    if (existing && !can(user, 'shifts.edit', existing)) throw new HttpError(403, 'You can only edit shifts at your own sites.');
    if (!can(user, 'shifts.edit', data)) throw new HttpError(403, 'You can only schedule shifts at your own sites.');

    // References must exist in this organization (composite FKs enforce it too; this gives clear messages).
    const errors = {};
    if (!(await t('sites').where({ org_id: org.id, id: data.site_id }).first())) errors.site_id = 'Choose a site';
    if (!(await t('positions').where({ org_id: org.id, id: data.position_id }).first())) errors.position_id = 'Choose a position';
    if (data.guard_id && !(await t('guards').where({ org_id: org.id, id: data.guard_id }).first())) errors.guard_id = 'Choose a guard';
    if (data.team_id && !(await t('teams').where({ org_id: org.id, id: data.team_id }).first())) errors.team_id = 'Choose a team';
    if (data.start_time === data.end_time) errors.end_time = 'Start and end are the same. For 24 hours, use two shifts.';
    if (Object.keys(errors).length) return { ok: false, errors };

    // Checks with the candidate in place of the existing row.
    const candidate = { ...(existing || {}), ...data, id: existing?.id || 'new', status: existing?.status || 'draft' };
    const ctx = await checkContext(t, org.id, data.date, data.date);
    const site = await t('sites').where({ id: data.site_id }).first();
    const pos = await t('positions').where({ id: data.position_id }).first();
    candidate.site_name = site.name;
    candidate.position_name = pos.name;
    const shifts = ctx.shifts.filter((s) => s.id !== candidate.id).concat(candidate);
    const issues = issuesFor(runChecks({ shifts, guards: ctx.guards, unavailable: ctx.unavailable, tz: org.timezone, from: addDays(data.date, -1), to: addDays(data.date, 1) }), candidate.id)
      .filter((i) => i.severity !== 'info');
    if (issues.length && !confirm) return { ok: false, needsConfirm: true, issues };

    const row = { ...data, updated_by: user.id, updated_at: t.fn.now() };
    // The guard must confirm again if the shift changed in a way they care about.
    const norm = (k, v) => (k.endsWith('_time') ? String(v).slice(0, 5) : v ?? null);
    if (existing && ['guard_id', 'date', 'start_time', 'end_time', 'site_id'].some((k) => norm(k, existing[k]) !== norm(k, row[k]))) {
      row.acknowledged_at = null;
    }
    let saved;
    if (existing) {
      [saved] = await t('shifts').where({ org_id: org.id, id }).update(row).returning('*');
    } else {
      [saved] = await t('shifts').insert({ ...row, org_id: org.id, status: 'draft', created_by: user.id }).returning('*');
    }
    const before = existing ? pick(existing) : null;
    const after = pick(saved);
    const changed = !before || EVENT_FIELDS.some((k) => String(before[k]) !== String(after[k]));
    if (changed) {
      await t('shift_events').insert({
        org_id: org.id, shift_id: saved.id, user_id: user.id, action: existing ? 'updated' : 'created',
        before: before && JSON.stringify(before), after: JSON.stringify(after), shift_date: saved.date,
        affected_guard_ids: [...new Set([before?.guard_id, after.guard_id].filter(Boolean))],
        announce: existing?.status === 'published',
        // Overridden checks are kept with the change, for the History tab.
        ...(issues.length ? { after: JSON.stringify({ ...after, _overridden: issues.map((i) => i.text) }) } : {}),
      });
    }
    return { ok: true, shift: saved, issues };
  });
}

/** Draft -> deleted. Published -> cancelled, and the guard is told at the next publish. */
async function removeShift({ org, user, id }) {
  return withOrg(org.id, async (t) => {
    const s = await t('shifts').where({ org_id: org.id, id }).first();
    if (!s) throw notFound('Shift');
    if (!can(user, 'shifts.edit', s)) throw new HttpError(403, 'You can only edit shifts at your own sites.');
    if (s.status === 'cancelled') return { action: 'none' };
    const base = { org_id: org.id, shift_id: s.id, user_id: user.id, before: JSON.stringify(pick(s)), shift_date: s.date,
      affected_guard_ids: s.guard_id ? [s.guard_id] : [] };
    if (s.status === 'draft') {
      await t('shifts').where({ org_id: org.id, id }).del();
      await t('shift_events').insert({ ...base, action: 'deleted', announce: false });
      return { action: 'deleted' };
    }
    const [after] = await t('shifts').where({ org_id: org.id, id }).update({ status: 'cancelled', updated_by: user.id, updated_at: t.fn.now() }).returning('*');
    await t('shift_events').insert({ ...base, action: 'cancelled', after: JSON.stringify(pick(after)), announce: true });
    return { action: 'cancelled' };
  });
}

/** Copy one week's shifts into another week as drafts (same guards). Skips exact duplicates. */
async function copyWeek({ org, user, fromStart, toStart }) {
  return withOrg(org.id, async (t) => {
    const src = await t('shifts').where({ org_id: org.id }).whereBetween('date', [fromStart, addDays(fromStart, 6)]).whereNot('status', 'cancelled');
    const dest = await t('shifts').where({ org_id: org.id }).whereBetween('date', [toStart, addDays(toStart, 6)]).whereNot('status', 'cancelled');
    const key = (s) => [s.date, s.site_id, s.position_id, hhmm(s.start_time), hhmm(s.end_time), s.guard_id || ''].join('|');
    const have = new Set(dest.map(key));
    const offset = Math.round((Date.parse(toStart) - Date.parse(fromStart)) / 86400000);
    let copied = 0; let skipped = 0; let notAllowed = 0;
    for (const s of src) {
      if (!can(user, 'shifts.edit', s)) { notAllowed++; continue; }
      const row = {
        org_id: org.id, site_id: s.site_id, position_id: s.position_id, team_id: s.team_id, guard_id: s.guard_id,
        date: addDays(s.date, offset), start_time: hhmm(s.start_time), end_time: hhmm(s.end_time), break_min: s.break_min,
        description: s.description, rate_override: s.rate_override, status: 'draft', source: `copy:${fromStart}`,
        created_by: user.id, updated_by: user.id,
      };
      if (have.has(key(row))) { skipped++; continue; }
      have.add(key(row));
      const [saved] = await t('shifts').insert(row).returning('*');
      await t('shift_events').insert({ org_id: org.id, shift_id: saved.id, user_id: user.id, action: 'created',
        after: JSON.stringify(pick(saved)), shift_date: saved.date, affected_guard_ids: saved.guard_id ? [saved.guard_id] : [], announce: false });
      copied++;
    }
    return { copied, skipped, notAllowed };
  });
}

/** The guard confirms they have seen a published shift of theirs. */
async function acknowledge({ org, user, id }) {
  if (!user.guard_id) throw new HttpError(403, 'Your login is not linked to a guard record.');
  return withOrg(org.id, async (t) => {
    const n = await t('shifts').where({ org_id: org.id, id, guard_id: user.guard_id, status: 'published' }).whereNull('acknowledged_at')
      .update({ acknowledged_at: t.fn.now() });
    if (!n && !(await t('shifts').where({ org_id: org.id, id, guard_id: user.guard_id, status: 'published' }).first())) throw notFound('Shift');
    return true;
  });
}

module.exports = { saveShift, removeShift, copyWeek, checkContext, inputSchema, acknowledge, EVENT_FIELDS };
