'use strict';
// Payroll asks; the scheduler answers. Payroll never changes hours itself (separation of duties):
// it asks the scheduler (or the site's supervisor) to verify a shift's hours. Approving, correcting
// or marking a no-show answers the question automatically (timeclock.js); "Checked, no change" answers it by hand.
const { withOrg } = require('../db/tenant');
const { can } = require('../policy');
const { HttpError, notFound } = require('../utils/errors');
const { audit } = require('./audit');

const clean = (v, max) => String(v || '').trim().slice(0, max);

async function ask({ org, user, shiftId, note, ip }) {
  const text = clean(note, 500);
  const row = await withOrg(org.id, async (t) => {
    // Find the shift first: another company's id is "not found", whatever the form contained.
    const s = await t('shifts').where({ org_id: org.id, id: shiftId }).first();
    if (!s || !s.guard_id || s.status !== 'published') throw notFound('Shift');
    if (!text) throw new HttpError(422, 'Write what should be checked, e.g. "Clock-out looks late, please confirm".');
    const open = await t('hours_queries').where({ org_id: org.id, shift_id: s.id }).whereNull('resolved_at').first();
    if (open) throw new HttpError(409, 'There is already an open question on this shift.');
    const [q] = await t('hours_queries').insert({ org_id: org.id, shift_id: s.id, note: text, created_by: user.id }).returning('*');
    return q;
  });
  await audit({ orgId: org.id, userId: user.id, action: 'hours.query', entity: 'shifts', entityId: shiftId, ip, meta: { note: text } });
  return row;
}

async function answer({ org, user, queryId, text, ip }) {
  const reply = clean(text, 500) || 'Checked, no change.';
  await withOrg(org.id, async (t) => {
    const q = await t('hours_queries').where({ 'hours_queries.org_id': org.id, 'hours_queries.id': queryId }).whereNull('resolved_at')
      .join('shifts', 'shifts.id', 'hours_queries.shift_id').first('hours_queries.*', 'shifts.site_id').forUpdate('hours_queries');
    if (!q) throw notFound('Question');
    if (!can(user, 'hours.answer', q)) throw new HttpError(403, 'You can only answer questions about your own sites.');
    await t('hours_queries').where({ id: q.id }).update({ answer: reply, resolved_by: user.id, resolved_at: t.fn.now() });
  });
  await audit({ orgId: org.id, userId: user.id, action: 'hours.answer', entity: 'hours_queries', entityId: queryId, ip, meta: { answer: reply } });
}

/** Open questions (answerers: their sites) and, for payroll, recent answers. */
async function list({ org, user, open = true, limit = 50 }) {
  return withOrg(org.id, async (t) => {
    const rows = await t('hours_queries').where('hours_queries.org_id', org.id)
      .modify((x) => (open ? x.whereNull('hours_queries.resolved_at') : x.whereNotNull('hours_queries.resolved_at')))
      .join('shifts', 'shifts.id', 'hours_queries.shift_id').join('guards', 'guards.id', 'shifts.guard_id').join('sites', 'sites.id', 'shifts.site_id')
      .leftJoin('users as a', 'a.id', 'hours_queries.created_by').leftJoin('users as r', 'r.id', 'hours_queries.resolved_by')
      .select('hours_queries.*', 'shifts.date', 'shifts.start_time', 'shifts.end_time', 'shifts.site_id', 'guards.name as guard_name', 'sites.name as site_name',
        'a.name as asked_by', 'r.name as answered_by')
      .orderBy(open ? 'hours_queries.created_at' : 'hours_queries.resolved_at', open ? 'asc' : 'desc').limit(limit);
    return rows.filter((r) => can(user, 'hours.query') || can(user, 'hours.answer', r));
  });
}

module.exports = { ask, answer, list };
