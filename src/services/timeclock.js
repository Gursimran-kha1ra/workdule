'use strict';
// Time clock rules.
//  - A guard clocks in to their own published shift, from clockInEarlyMin before the start until it ends.
//  - The server's clock is the time used; the phone only sends its position and accuracy.
//  - Clock-in must be at the site (geo.checkPosition). Outside: refused, unless the guard gives a
//    reason, which records the clock-in as "pending" for the office to approve.
//  - Clock-out is accepted anywhere (a guard who forgot must still be able to finish), but flagged
//    when outside the radius or early.
//  - Pay uses clock_in / clock_out only once the office approves (hours.js). recorded_* never change.
const { withOrg } = require('../db/tenant');
const { can } = require('../policy');
const { HttpError, notFound } = require('../utils/errors');
const { scheduledInterval } = require('./hours');
const { checkPosition } = require('./geo');
const { orgSettings } = require('../config/orgDefaults');
const { addDays, localToEpoch, epochToLocal, todayIn } = require('../utils/time');
const { audit } = require('./audit');

const MIN = 60000;

function position(input) {
  const lat = Number(input?.lat); const lng = Number(input?.lng); const accuracy = Number(input?.accuracy);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? Math.min(accuracy, 100000) : null };
}

/** The guard's shift that is clock-able right now (or already clocked in and not out). */
async function currentShift(t, org, guardId, now = Date.now()) {
  const cfg = orgSettings(org).timeclock;
  const today = todayIn(org.timezone, now);
  const shifts = await t('shifts').where('shifts.org_id', org.id).where('shifts.guard_id', guardId).where('shifts.status', 'published')
    .whereBetween('shifts.date', [addDays(today, -1), addDays(today, 1)])
    .join('sites', 'sites.id', 'shifts.site_id').join('positions', 'positions.id', 'shifts.position_id')
    .leftJoin('time_entries', 'time_entries.shift_id', 'shifts.id')
    .select('shifts.*', 'sites.name as site_name', 'sites.address as site_address', 'sites.latitude', 'sites.longitude', 'sites.geofence_radius_m',
      'positions.name as position_name', 'positions.color as position_color',
      'time_entries.id as entry_id', 'time_entries.recorded_in_at', 'time_entries.recorded_out_at', 'time_entries.status as entry_status', 'time_entries.flags');
  const withTimes = shifts.map((s) => ({ ...s, ...scheduledInterval(s, org.timezone) }));
  // 1. clocked in, not out yet
  const open = withTimes.find((s) => s.recorded_in_at && !s.recorded_out_at);
  if (open) return { shift: open, state: 'in' };
  // 2. a shift inside its clock-in window, not yet clocked
  const can = withTimes.filter((s) => !s.recorded_in_at && now >= s.start - cfg.clockInEarlyMin * MIN && now < s.end)
    .sort((a, b) => a.start - b.start);
  if (can.length) return { shift: can[0], state: 'ready' };
  // 3. the next one coming up (for display)
  const next = withTimes.filter((s) => !s.recorded_in_at && s.start > now).sort((a, b) => a.start - b.start)[0];
  return { shift: next || null, state: next ? 'upcoming' : 'none' };
}

async function clockIn({ org, user, input, ip, now = Date.now() }) {
  if (!user.guard_id) throw new HttpError(403, 'Your login is not linked to a guard record.');
  const cfg = orgSettings(org).timeclock;
  const pos = position(input);
  const reason = String(input?.reason || '').trim().slice(0, 500);
  return withOrg(org.id, async (t) => {
    const cur = await currentShift(t, org, user.guard_id, now);
    if (cur.state === 'in') throw new HttpError(409, 'You are already clocked in.');
    if (cur.state !== 'ready') throw new HttpError(409, `There is no shift to clock in to right now. You can clock in from ${cfg.clockInEarlyMin} minutes before your shift.`);
    const s = cur.shift;
    const geo = checkPosition(s, pos);
    const flags = [];
    if (now > s.start + cfg.lateGraceMin * MIN) flags.push('late');
    if (geo.reason === 'no_site_location') flags.push('no_site_location');
    let status = 'open';
    if (!geo.ok) {
      if (!reason) {
        return { ok: false, geo, shift: s, message: messageFor(geo, s) };
      }
      flags.push(geo.reason === 'outside' ? 'outside_radius' : geo.reason === 'imprecise' ? 'imprecise_location' : 'no_position', 'exception');
      status = 'pending';
    }
    const at = new Date(now);
    await t('time_entries').insert({
      org_id: org.id, shift_id: s.id, guard_id: user.guard_id, source: 'app', status, flags,
      recorded_in_at: at, clock_in: at, exception_reason: status === 'pending' ? reason : null,
      in_lat: pos?.lat ?? null, in_lng: pos?.lng ?? null, in_accuracy_m: pos?.accuracy != null ? Math.round(pos.accuracy) : null, in_distance_m: geo.distance,
    });
    await audit({ orgId: org.id, userId: user.id, action: status === 'pending' ? 'clock.in_exception' : 'clock.in', entity: 'shifts', entityId: s.id, ip,
      meta: { distance: geo.distance, accuracy: pos?.accuracy ?? null, flags } });
    return { ok: true, status, shift: s, flags, geo };
  });
}

async function clockOut({ org, user, input, ip, now = Date.now() }) {
  if (!user.guard_id) throw new HttpError(403, 'Your login is not linked to a guard record.');
  const cfg = orgSettings(org).timeclock;
  const pos = position(input);
  return withOrg(org.id, async (t) => {
    const cur = await currentShift(t, org, user.guard_id, now);
    if (cur.state !== 'in') throw new HttpError(409, 'You are not clocked in.');
    const s = cur.shift;
    const entry = await t('time_entries').where({ org_id: org.id, shift_id: s.id }).forUpdate().first();
    const geo = checkPosition(s, pos);
    const flags = [...(entry.flags || [])];
    if (now < s.end - cfg.earlyLeaveGraceMin * MIN) flags.push('early_leave');
    if (!geo.ok && geo.reason !== 'no_site_location') flags.push('outside_on_clock_out');
    const at = new Date(now);
    await t('time_entries').where({ id: entry.id }).update({
      recorded_out_at: at, clock_out: at, flags: [...new Set(flags)], updated_at: t.fn.now(),
      status: entry.status === 'pending' || flags.includes('outside_on_clock_out') ? 'pending' : 'submitted',
      out_lat: pos?.lat ?? null, out_lng: pos?.lng ?? null, out_accuracy_m: pos?.accuracy != null ? Math.round(pos.accuracy) : null, out_distance_m: geo.distance,
    });
    await audit({ orgId: org.id, userId: user.id, action: 'clock.out', entity: 'shifts', entityId: s.id, ip, meta: { distance: geo.distance, flags } });
    return { ok: true, shift: s, flags };
  });
}

function messageFor(geo, s) {
  if (geo.reason === 'outside') return `You are about ${geo.distance} m from ${s.site_name}. Clock-in works within ${s.geofence_radius_m} m of the site.`;
  if (geo.reason === 'imprecise') return 'Your phone could not get a precise location. Step outside or turn on precise location, then try again.';
  return 'Workdule could not read your location. Allow location for this site in your browser, then try again.';
}

// ---------------------------------------------------------------- office

/** Shifts in a range with their time entries, for the Time clock page. */
async function review({ org, user, from, to, filter = 'review', now = Date.now() }) {
  return withOrg(org.id, async (t) => {
    const rows = await t('shifts').where('shifts.org_id', org.id).whereBetween('shifts.date', [from, to])
      .where('shifts.status', 'published').whereNotNull('shifts.guard_id')
      .join('sites', 'sites.id', 'shifts.site_id').join('positions', 'positions.id', 'shifts.position_id')
      .join('guards', 'guards.id', 'shifts.guard_id')
      .leftJoin('time_entries', 'time_entries.shift_id', 'shifts.id')
      // Guards without an active login can't clock in: their shifts are approved from the schedule.
      .select(t.raw(`EXISTS (SELECT 1 FROM users u WHERE u.org_id = shifts.org_id AND u.guard_id = shifts.guard_id AND u.active) AS on_app`))
      .select('shifts.id', 'shifts.date', 'shifts.start_time', 'shifts.end_time', 'shifts.site_id', 'shifts.break_min', 'shifts.status as shift_status',
        'sites.name as site_name', 'positions.name as position_name', 'guards.name as guard_name',
        'time_entries.id as entry_id', 'time_entries.status', 'time_entries.flags', 'time_entries.recorded_in_at', 'time_entries.recorded_out_at',
        'time_entries.clock_in', 'time_entries.clock_out', 'time_entries.in_distance_m', 'time_entries.in_accuracy_m', 'time_entries.out_distance_m',
        'time_entries.exception_reason', 'time_entries.no_show', 'time_entries.approved_at', 'time_entries.adjusted_reason')
      // Payroll's open question about this shift's hours, if any (hours_queries).
      .select(t.raw(`(SELECT json_build_object('id', q.id, 'note', q.note, 'by', u.name, 'at', q.created_at)
        FROM hours_queries q LEFT JOIN users u ON u.id = q.created_by WHERE q.shift_id = shifts.id AND q.resolved_at IS NULL LIMIT 1) AS query`))
      .orderBy([{ column: 'shifts.date' }, { column: 'shifts.start_time' }]);
    // Approvers see their shifts (supervisors: own sites). Payroll sees all, read-only, to ask questions.
    const seesAll = can(user, 'hours.query');
    const out = rows.filter((r) => seesAll || can(user, 'timeclock.approve', r)).map((r) => {
      const iv = scheduledInterval(r, org.timezone);
      const started = now >= iv.start;
      const ended = now >= iv.end;
      const missing = started && !r.entry_id && r.on_app; // on the app but never clocked in: a real problem
      const offApp = !r.entry_id && !r.on_app && ended; // not on the app: approve the scheduled times
      const needsReview = r.status === 'pending' || r.status === 'submitted' || r.status === 'open' || missing || offApp || Boolean(r.query);
      return { ...r, start: iv.start, end: iv.end, started, ended, missing, offApp, needsReview, canApprove: can(user, 'timeclock.approve', r),
        inLocal: r.recorded_in_at ? epochToLocal(new Date(r.recorded_in_at).getTime(), org.timezone) : null,
        outLocal: r.recorded_out_at ? epochToLocal(new Date(r.recorded_out_at).getTime(), org.timezone) : null,
        payIn: r.clock_in ? epochToLocal(new Date(r.clock_in).getTime(), org.timezone) : null,
        payOut: r.clock_out ? epochToLocal(new Date(r.clock_out).getTime(), org.timezone) : null };
    });
    return filter === 'all' ? out : out.filter((r) => r.needsReview);
  });
}

/** Approving, correcting or marking a no-show answers payroll's open question about that shift. */
async function resolveQueries(t, org, user, shiftId, answer) {
  await t('hours_queries').where({ org_id: org.id, shift_id: shiftId }).whereNull('resolved_at')
    .update({ answer, resolved_by: user.id, resolved_at: t.fn.now() });
}

async function loadForOffice(t, org, user, shiftId) {
  const s = await t('shifts').where({ org_id: org.id, id: shiftId }).first();
  if (!s || !s.guard_id) throw notFound('Shift');
  if (!can(user, 'timeclock.approve', s)) throw new HttpError(403, 'You can only approve times at your own sites.');
  const e = await t('time_entries').where({ org_id: org.id, shift_id: shiftId }).forUpdate().first();
  return { s, e };
}

/** mode 'actual' pays the clocked times; 'scheduled' pays the scheduled times. */
async function approve({ org, user, shiftId, mode = 'actual', ip }) {
  return withOrg(org.id, async (t) => {
    const { s, e } = await loadForOffice(t, org, user, shiftId);
    const patch = { status: 'approved', approved_at: t.fn.now(), approved_by: user.id, updated_at: t.fn.now() };
    if (!e) {
      if (mode !== 'scheduled') throw new HttpError(409, 'Nothing was clocked for this shift. Pay the scheduled times, correct them, or mark a no-show.');
      // Nothing clocked (guard not on the app, or phone problems): approve the scheduled times.
      await t('time_entries').insert({ ...patch, org_id: org.id, shift_id: s.id, guard_id: s.guard_id, source: 'schedule', clock_in: null, clock_out: null });
    } else {
      if (!e.recorded_out_at && mode === 'actual' && !e.clock_out) throw new HttpError(409, 'This guard has not clocked out yet. Correct the times first.');
      if (mode === 'scheduled') Object.assign(patch, { clock_in: null, clock_out: null });
      await t('time_entries').where({ id: e.id }).update(patch);
    }
    await resolveQueries(t, org, user, s.id, mode === 'scheduled' ? 'Approved at the scheduled times.' : 'Approved the clocked times.');
    await audit({ orgId: org.id, userId: user.id, action: `timeclock.approve_${mode}`, entity: 'shifts', entityId: s.id, ip, trx: t });
  });
}

/** Office sets the pay times by hand (forgot to clock out, phone dead...). Times are local HH:MM. */
async function correct({ org, user, shiftId, clockIn, clockOut, reason, ip }) {
  return withOrg(org.id, async (t) => {
    const { s, e } = await loadForOffice(t, org, user, shiftId);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clockIn || '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(clockOut || '')) {
      throw new HttpError(422, 'Enter both times as HH:MM.');
    }
    if (!String(reason || '').trim()) throw new HttpError(422, 'Give a reason for the correction; it is kept with the times.');
    const tz = org.timezone;
    // Clock-in: the day (before, on, after the shift date) closest to the scheduled start.
    // Clock-out: the first time after the clock-in.
    const sched = scheduledInterval(s, tz);
    const inMs = [-1, 0, 1].map((d) => localToEpoch(addDays(s.date, d), clockIn, tz))
      .reduce((best, c) => (Math.abs(c - sched.start) < Math.abs(best - sched.start) ? c : best));
    const inDate = epochToLocal(inMs, tz).date;
    let outMs = localToEpoch(inDate, clockOut, tz);
    if (outMs <= inMs) outMs = localToEpoch(addDays(inDate, 1), clockOut, tz);
    const row = { clock_in: new Date(inMs), clock_out: new Date(outMs), adjusted_by: user.id, adjusted_reason: String(reason).trim().slice(0, 500),
      status: 'approved', approved_at: t.fn.now(), approved_by: user.id, no_show: false, updated_at: t.fn.now() };
    if (e) await t('time_entries').where({ id: e.id }).update({ ...row, flags: [...new Set([...(e.flags || []), 'manual'])] });
    else await t('time_entries').insert({ ...row, org_id: org.id, shift_id: s.id, guard_id: s.guard_id, source: 'manual', flags: ['manual'] });
    await resolveQueries(t, org, user, s.id, `Corrected to ${clockIn}–${clockOut}: ${String(reason).trim().slice(0, 300)}`);
    await audit({ orgId: org.id, userId: user.id, action: 'timeclock.correct', entity: 'shifts', entityId: s.id, ip, meta: { clockIn, clockOut, reason }, trx: t });
  });
}

/** Approve scheduled times for every ended shift of guards who are not on the app, in a date range. */
async function approveOffAppScheduled({ org, user, from, to, ip, now = Date.now() }) {
  const rows = await review({ org, user, from, to, filter: 'review', now });
  const targets = rows.filter((r) => r.offApp && r.canApprove);
  for (const r of targets) await approve({ org, user, shiftId: r.id, mode: 'scheduled', ip });
  return targets.length;
}

async function noShow({ org, user, shiftId, ip }) {
  return withOrg(org.id, async (t) => {
    const { s, e } = await loadForOffice(t, org, user, shiftId);
    const row = { no_show: true, status: 'approved', approved_at: t.fn.now(), approved_by: user.id, updated_at: t.fn.now() };
    if (e) await t('time_entries').where({ id: e.id }).update(row);
    else await t('time_entries').insert({ ...row, org_id: org.id, shift_id: s.id, guard_id: s.guard_id, source: 'manual' });
    await resolveQueries(t, org, user, s.id, 'Marked as a no-show (pays 0 h).');
    await audit({ orgId: org.id, userId: user.id, action: 'timeclock.no_show', entity: 'shifts', entityId: s.id, ip, trx: t });
  });
}

module.exports = { clockIn, clockOut, currentShift, review, approve, approveOffAppScheduled, correct, noShow, position };
