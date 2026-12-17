'use strict';
// Open shifts. Two modes per organization (orgDefaults.openShifts.mode):
//   take     (default) the guard taps "Take shift" and gets it at once, if the checks allow it.
//            Errors (double booking, expired licence, inactive) block; warnings (long stretch,
//            short rest, unavailable) still allow it but mark it "Needs office check". The office
//            sees it as "Picked up" and can confirm, edit or unassign (the guard is then told).
//   request  the guard asks; the office approves one guard (through saveShift, so the normal
//            checks, history and "tell the guard at the next publish" rule apply).
const { withOrg } = require('../db/tenant');
const { can } = require('../policy');
const { HttpError, notFound } = require('../utils/errors');
const { addDays, todayIn } = require('../utils/time');
const { orgSettings } = require('../config/orgDefaults');
const { scheduledInterval, scheduledHours, timeRange } = require('./hours');
const { runChecks, issuesFor } = require('./checks');
const { checkContext, saveShift, EVENT_FIELDS } = require('./shifts');
const { effectiveRate, guardRateOn } = require('./rates');
const { adapterFor, normalizePhone } = require('../adapters/messaging');
const fmt = require('../utils/format');
const { audit } = require('./audit');

const hhmm = (t) => String(t).slice(0, 5);

/** Open shifts a guard could take: published, nobody assigned, not clashing with their own shifts. */
async function forGuard({ org, user }) {
  const today = todayIn(org.timezone);
  const until = addDays(today, orgSettings(org).guardShiftsWeeks * 7);
  return withOrg(org.id, async (t) => {
    const open = await t('shifts').where('shifts.org_id', org.id).whereNull('shifts.guard_id').where('shifts.status', 'published')
      .whereBetween('shifts.date', [today, until])
      .join('sites', 'sites.id', 'shifts.site_id').join('positions', 'positions.id', 'shifts.position_id')
      .select('shifts.*', 'sites.name as site_name', 'sites.address as site_address', 'positions.name as position_name', 'positions.color as position_color')
      .orderBy(['shifts.date', 'shifts.start_time']);
    const mine = await t('shifts').where({ org_id: org.id, guard_id: user.guard_id }).whereNot('status', 'cancelled')
      .whereBetween('date', [addDays(today, -1), addDays(until, 1)]);
    const requests = await t('open_shift_requests').where({ org_id: org.id, guard_id: user.guard_id });
    const reqBy = new Map(requests.map((r) => [r.shift_id, r]));
    const ivMine = mine.map((s) => scheduledInterval(s, org.timezone));
    return open.map((s) => {
      const iv = scheduledInterval(s, org.timezone);
      return { ...s, hours: scheduledHours(s, org.timezone), range: timeRange(s), request: reqBy.get(s.id) || null,
        clash: ivMine.some((m) => m.start < iv.end && iv.start < m.end), started: Date.now() >= iv.start };
    }).filter((s) => !s.clash || s.request);
  });
}

async function request({ org, user, shiftId, note }) {
  if (!user.guard_id) throw new HttpError(403, 'Your login is not linked to a guard record.');
  return withOrg(org.id, async (t) => {
    const s = await t('shifts').where({ org_id: org.id, id: shiftId, status: 'published' }).whereNull('guard_id').first();
    if (!s) throw new HttpError(409, 'This shift is no longer open.');
    const existing = await t('open_shift_requests').where({ org_id: org.id, shift_id: shiftId, guard_id: user.guard_id }).first();
    if (existing && existing.status === 'pending') return existing;
    const row = { status: 'pending', note: note ? String(note).slice(0, 300) : null, decided_by: null, decided_at: null };
    if (existing) return (await t('open_shift_requests').where({ id: existing.id }).update(row).returning('*'))[0];
    return (await t('open_shift_requests').insert({ ...row, org_id: org.id, shift_id: shiftId, guard_id: user.guard_id }).returning('*'))[0];
  });
}

async function withdraw({ org, user, requestId }) {
  return withOrg(org.id, async (t) => {
    const n = await t('open_shift_requests').where({ org_id: org.id, id: requestId, guard_id: user.guard_id, status: 'pending' }).update({ status: 'withdrawn' });
    if (!n) throw notFound('Request');
  });
}

/** Pending requests with what the checks would say if each guard got the shift. */
async function forOffice({ org, user }) {
  return withOrg(org.id, async (t) => {
    const rows = await t('open_shift_requests').where('open_shift_requests.org_id', org.id).where('open_shift_requests.status', 'pending')
      .join('shifts', 'shifts.id', 'open_shift_requests.shift_id').join('guards', 'guards.id', 'open_shift_requests.guard_id')
      .join('sites', 'sites.id', 'shifts.site_id').join('positions', 'positions.id', 'shifts.position_id')
      .select('open_shift_requests.*', 'shifts.date', 'shifts.start_time', 'shifts.end_time', 'shifts.site_id', 'shifts.guard_id as assigned_guard_id',
        'guards.name as guard_name', 'sites.name as site_name', 'positions.name as position_name')
      .orderBy([{ column: 'shifts.date' }, { column: 'shifts.start_time' }, { column: 'open_shift_requests.created_at' }]);
    const visible = rows.filter((r) => can(user, 'requests.decide', r));
    if (!visible.length) return [];
    const dates = visible.map((r) => r.date).sort();
    const ctx = await checkContext(t, org.id, dates[0], dates.at(-1));
    return visible.map((r) => {
      const shift = ctx.shifts.find((s) => s.id === r.shift_id);
      const candidate = { ...shift, guard_id: r.guard_id };
      const shifts = ctx.shifts.filter((s) => s.id !== r.shift_id).concat(candidate);
      const issues = issuesFor(runChecks({ shifts, guards: ctx.guards, unavailable: ctx.unavailable, tz: org.timezone, from: addDays(r.date, -1), to: addDays(r.date, 1) }), r.shift_id)
        .filter((i) => i.severity !== 'info');
      return { ...r, range: `${hhmm(r.start_time)}–${hhmm(r.end_time)}`, issues, stillOpen: !r.assigned_guard_id };
    });
  });
}

async function decide({ org, user, requestId, approve, ip }) {
  const req = await withOrg(org.id, (t) => t('open_shift_requests').where({ org_id: org.id, id: requestId }).first());
  if (!req) throw notFound('Request');
  const shift = await withOrg(org.id, (t) => t('shifts').where({ org_id: org.id, id: req.shift_id }).first());
  if (!can(user, 'requests.decide', shift)) throw new HttpError(403, 'You can only decide requests at your own sites.');
  if (req.status !== 'pending') throw new HttpError(409, 'This request was already handled.');
  if (!approve) {
    await withOrg(org.id, (t) => t('open_shift_requests').where({ id: req.id }).update({ status: 'declined', decided_by: user.id, decided_at: t.fn.now() }));
    await audit({ orgId: org.id, userId: user.id, action: 'open_shift.declined', entity: 'shifts', entityId: shift.id, ip });
    return { approved: false };
  }
  if (shift.guard_id || shift.status !== 'published') throw new HttpError(409, 'This shift is no longer open.');
  const input = { date: shift.date, start_time: hhmm(shift.start_time), end_time: hhmm(shift.end_time), break_min: shift.break_min,
    site_id: shift.site_id, position_id: shift.position_id, team_id: shift.team_id, description: shift.description,
    rate_override: shift.rate_override, guard_id: req.guard_id };
  const r = await saveShift({ org, user, id: shift.id, input, confirm: true }); // the office saw the checks on the Requests page
  if (!r.ok) throw new HttpError(422, Object.values(r.errors || {}).join(' ') || 'Could not assign the shift.');
  await withOrg(org.id, async (t) => {
    await t('open_shift_requests').where({ id: req.id }).update({ status: 'approved', decided_by: user.id, decided_at: t.fn.now() });
    await t('open_shift_requests').where({ org_id: org.id, shift_id: shift.id, status: 'pending' }).update({ status: 'closed', decided_by: user.id, decided_at: t.fn.now() });
  });
  await audit({ orgId: org.id, userId: user.id, action: 'open_shift.approved', entity: 'shifts', entityId: shift.id, ip, meta: { guard: req.guard_id } });
  return { approved: true, shift: r.shift };
}

const pickRow = (row) => Object.fromEntries(EVENT_FIELDS.map((k) => [k, row?.[k] ?? null]));
const mode = (org) => (orgSettings(org).openShifts?.mode === 'request' ? 'request' : 'take');

/**
 * Guard takes an open shift. First tap wins: the row is locked and must still be open.
 * Returns { ok: true, shift, warnings } or { ok: false, blocked: true, issues } (nothing changed).
 */
async function take({ org, user, shiftId, ip, now = Date.now() }) {
  if (!user.guard_id) throw new HttpError(403, 'Your login is not linked to a guard record.');
  if (mode(org) !== 'take') throw new HttpError(409, 'Your office approves open shifts. Send a request instead.');
  const result = await withOrg(org.id, async (t) => {
    const s = await t('shifts').where({ org_id: org.id, id: shiftId }).forUpdate().first();
    if (!s || s.status !== 'published') throw notFound('Shift');
    if (s.guard_id) throw new HttpError(409, s.guard_id === user.guard_id ? 'This shift is already yours.' : 'Someone just took this shift.');
    if (now >= scheduledInterval(s, org.timezone).start) throw new HttpError(409, 'This shift has already started. Call the office if you can still cover it.');

    const ctx = await checkContext(t, org.id, s.date, s.date);
    const candidate = { ...ctx.shifts.find((x) => x.id === s.id), guard_id: user.guard_id };
    const shifts = ctx.shifts.filter((x) => x.id !== s.id).concat(candidate);
    const issues = issuesFor(runChecks({ shifts, guards: ctx.guards, unavailable: ctx.unavailable, tz: org.timezone, from: addDays(s.date, -1), to: addDays(s.date, 1) }), s.id)
      .filter((i) => i.severity !== 'info' && (!i.guardId || i.guardId === user.guard_id));
    const errors = issues.filter((i) => i.severity === 'error');
    if (errors.length) return { ok: false, blocked: true, issues: errors };
    const warnings = issues.filter((i) => i.severity === 'warning').map((i) => i.text);

    // The guard's own rate may be higher than the site's (rate rule, frozen at take like at publish).
    const site = await t('sites').where({ org_id: org.id, id: s.site_id }).first();
    const history = await t('guard_pay_rates').where({ org_id: org.id, guard_id: user.guard_id });
    const { rate } = effectiveRate({ override: s.rate_override, siteRate: site?.pay_rate, guardRate: guardRateOn(history, s.date) });

    const [saved] = await t('shifts').where({ id: s.id }).update({
      guard_id: user.guard_id, picked_up_at: t.fn.now(), picked_up_by: user.id, pickup_status: 'to_confirm', pickup_warnings: warnings,
      acknowledged_at: t.fn.now(), pay_rate_snapshot: rate, updated_by: user.id, updated_at: t.fn.now(),
    }).returning('*');
    await t('shift_events').insert({ org_id: org.id, shift_id: s.id, user_id: user.id, action: 'updated',
      before: JSON.stringify(pickRow(s)), after: JSON.stringify({ ...pickRow(saved), _picked_up: true, ...(warnings.length ? { _overridden: warnings } : {}) }),
      shift_date: s.date, affected_guard_ids: [user.guard_id], announce: false, announced_at: t.fn.now() });
    await t('open_shift_requests').where({ org_id: org.id, shift_id: s.id, status: 'pending' })
      .update({ status: 'closed', decided_by: user.id, decided_at: t.fn.now() });
    return { ok: true, shift: saved, warnings };
  });
  if (result.ok) {
    await audit({ orgId: org.id, userId: user.id, action: 'open_shift.taken', entity: 'shifts', entityId: shiftId, ip, meta: { warnings: result.warnings } });
  }
  return result;
}

/** Picked-up shifts waiting for the office (supervisors: their own sites). */
async function pickupsForOffice({ org, user }) {
  return withOrg(org.id, async (t) => {
    const rows = await t('shifts').where('shifts.org_id', org.id).where('shifts.pickup_status', 'to_confirm').whereNot('shifts.status', 'cancelled')
      .join('guards', 'guards.id', 'shifts.guard_id').join('sites', 'sites.id', 'shifts.site_id').join('positions', 'positions.id', 'shifts.position_id')
      .select('shifts.*', 'guards.name as guard_name', 'sites.name as site_name', 'positions.name as position_name')
      .orderBy([{ column: 'shifts.date' }, { column: 'shifts.start_time' }]);
    return rows.filter((r) => can(user, 'requests.decide', r)).map((r) => ({ ...r, range: `${hhmm(r.start_time)}–${hhmm(r.end_time)}` }));
  });
}

async function loadPickup(t, org, user, shiftId) {
  const s = await t('shifts').where({ org_id: org.id, id: shiftId }).forUpdate().first();
  if (!s || !s.pickup_status) throw notFound('Picked-up shift');
  if (!can(user, 'requests.decide', s)) throw new HttpError(403, 'You can only handle shifts at your own sites.');
  return s;
}

async function confirmPickup({ org, user, shiftId, ip }) {
  await withOrg(org.id, async (t) => {
    const s = await loadPickup(t, org, user, shiftId);
    await t('shifts').where({ id: s.id }).update({ pickup_status: 'confirmed', updated_by: user.id, updated_at: t.fn.now() });
  });
  await audit({ orgId: org.id, userId: user.id, action: 'open_shift.pickup_confirmed', entity: 'shifts', entityId: shiftId, ip });
}

/** Office takes a picked-up shift back: open again, and the guard gets a message right away. */
async function unassign({ org, user, shiftId, reason, ip }) {
  const out = await withOrg(org.id, async (t) => {
    const s = await loadPickup(t, org, user, shiftId);
    if (!s.guard_id) throw new HttpError(409, 'This shift is already open.');
    const guard = await t('guards').where({ org_id: org.id, id: s.guard_id }).first();
    const [saved] = await t('shifts').where({ id: s.id }).update({
      guard_id: null, picked_up_at: null, picked_up_by: null, pickup_status: null, pickup_warnings: [], acknowledged_at: null,
      updated_by: user.id, updated_at: t.fn.now(),
    }).returning('*');
    await t('shift_events').insert({ org_id: org.id, shift_id: s.id, user_id: user.id, action: 'updated',
      before: JSON.stringify(pickRow(s)), after: JSON.stringify({ ...pickRow(saved), _unassigned: reason || true }),
      shift_date: s.date, affected_guard_ids: [guard.id], announce: false, announced_at: t.fn.now() });
    // Tell the guard now, so they don't turn up for a shift that is no longer theirs.
    const settings = orgSettings(org);
    const body = [
      `${org.name} - shift update for ${guard.name}`,
      '',
      'This shift you picked up is no longer yours:',
      `${fmt.dowDdMon(s.date)} | ${hhmm(s.start_time)} - ${hhmm(s.end_time)}`,
      ...(reason ? ['', `Reason: ${String(reason).slice(0, 200)}`] : []),
      '',
      'Sorry for the change. Call the office if you have questions.',
    ].join('\n');
    const adapter = adapterFor(org);
    const to = normalizePhone(guard.phone, settings.defaultCountryCode);
    const sent = await adapter.send({ to, body });
    const [log] = await t('message_logs').insert({ org_id: org.id, guard_id: guard.id, kind: 'schedule_update', channel: adapter.channel,
      to, body, status: sent.status, link: sent.link ?? null, created_by: user.id }).returning('*');
    return { guard, message: log };
  });
  await audit({ orgId: org.id, userId: user.id, action: 'open_shift.unassigned', entity: 'shifts', entityId: shiftId, ip, meta: { guard: out.guard.id, reason: reason || null } });
  return out;
}

module.exports = { forGuard, request, withdraw, forOffice, decide, take, pickupsForOffice, confirmPickup, unassign, mode };
