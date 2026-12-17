'use strict';
// Guard (phone) pages: my shifts + clock in/out, open shifts, availability, profile.
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const m = require('../models');
const { withOrg, isUuid } = require('../db/tenant');
const { HttpError, notFound } = require('../utils/errors');
const { addDays, todayIn, epochToLocal } = require('../utils/time');
const { orgSettings } = require('../config/orgDefaults');
const { scheduledHours, timeRange } = require('../services/hours');
const { guardRateOn } = require('../services/rates');
const timeclock = require('../services/timeclock');
const openShifts = require('../services/openShifts');
const { acknowledge } = require('../services/shifts');
const { describe: describeAvail, DOW } = require('../services/availability');
const { hashPassword } = require('../services/authService');
const { audit } = require('../services/audit');
const fmt = require('../utils/format');
const f = require('../validators/fields');

const view = (res, page, locals) => res.render(`pages/guard/${page}`, { layout: 'layouts/guard', ...locals });
const needGuard = (req) => { if (!req.user.guard_id) throw new HttpError(403, 'Your login is not linked to a guard record yet. Ask your office.'); };
const isFetch = (req) => req.get('x-requested-with') === 'fetch';

async function home(req, res, extra = {}) {
  const org = req.org;
  const today = todayIn(org.timezone);
  let shifts = []; let clock = { state: 'none', shift: null };
  if (req.user.guard_id) {
    const until = addDays(today, orgSettings(org).guardShiftsWeeks * 7);
    shifts = await withOrg(org.id, (t) => t('shifts')
      .join('sites', 'sites.id', 'shifts.site_id').join('positions', 'positions.id', 'shifts.position_id')
      .leftJoin('time_entries', 'time_entries.shift_id', 'shifts.id')
      .where({ 'shifts.org_id': org.id, 'shifts.guard_id': req.user.guard_id, 'shifts.status': 'published' })
      .whereBetween('shifts.date', [addDays(today, -1), until])
      .select('shifts.*', 'sites.name as site_name', 'sites.address as site_address', 'positions.name as position_name', 'positions.color as position_color',
        'time_entries.recorded_in_at', 'time_entries.recorded_out_at', 'time_entries.status as entry_status')
      .orderBy(['shifts.date', 'shifts.start_time']));
    clock = await withOrg(org.id, (t) => timeclock.currentShift(t, org, req.user.guard_id));
  }
  const tz = org.timezone;
  const local = (v) => (v ? epochToLocal(new Date(v).getTime(), tz).time : null);
  view(res.status(extra.status || 200), 'home', {
    title: 'My shifts', today, tab: 'shifts', clock: { ...clock, inAt: local(clock.shift?.recorded_in_at) },
    shifts: shifts.map((s) => ({ ...s, hours: scheduledHours(s, tz), range: timeRange(s), inAt: local(s.recorded_in_at), outAt: local(s.recorded_out_at) })),
    clockMessage: null, askReason: false, pageScripts: ['/js/features/clock.js'], ...extra,
  });
}

const availSchema = z.object({
  kind: z.enum(['date', 'weekly']),
  date: z.string().optional(),
  weekday: z.string().optional(),
  all_day: z.string().optional(),
  start_time: z.string().optional(),
  end_time: z.string().optional(),
  reason: f.optText(200),
});

/** Validate an availability form (shared by guards and the office). */
function parseAvailability(body, tz) {
  const p = availSchema.safeParse(body);
  if (!p.success) return { errors: { _form: 'Check the form.' } };
  const v = p.data; const errors = {};
  const row = { reason: v.reason, date: null, weekday: null, start_time: null, end_time: null };
  if (v.kind === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date || '')) errors.date = 'Choose a date';
    else if (v.date < todayIn(tz)) errors.date = 'Choose today or a later date';
    row.date = v.date;
  } else {
    if (!/^[1-7]$/.test(v.weekday || '')) errors.weekday = 'Choose a day';
    row.weekday = Number(v.weekday);
  }
  if (!v.all_day) {
    const ok = (x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x || '');
    if (!ok(v.start_time) || !ok(v.end_time)) errors.start_time = 'Enter both times, or tick "All day"';
    else if (v.start_time === v.end_time) errors.start_time = 'Start and end are the same';
    row.start_time = v.start_time; row.end_time = v.end_time;
  }
  return Object.keys(errors).length ? { errors } : { row };
}

module.exports = {
  home: (req, res) => home(req, res),

  async clock(req, res) {
    needGuard(req);
    const action = req.body.action === 'out' ? 'out' : 'in';
    const input = { lat: req.body.lat, lng: req.body.lng, accuracy: req.body.accuracy, reason: req.body.retry ? '' : req.body.reason };
    if (action === 'out') {
      const r = await timeclock.clockOut({ org: req.org, user: req.user, input, ip: req.ip });
      req.flash('success', r.flags.includes('early_leave') ? 'Clocked out (before the end of your shift; the office will see this).' : 'Clocked out. Thank you.');
      return res.redirect('/me');
    }
    const r = await timeclock.clockIn({ org: req.org, user: req.user, input, ip: req.ip });
    if (!r.ok) {
      // Outside the site (or no location): explain, and offer to ask the office with a reason.
      return home(req, res, { status: 422, clockMessage: r.message, askReason: true, lastPos: input });
    }
    req.flash(r.status === 'pending' ? 'warning' : 'success', r.status === 'pending'
      ? 'Clock-in recorded and sent to the office for approval.'
      : `Clocked in at ${r.shift.site_name}${r.flags.includes('late') ? ' (late)' : ''}.`);
    res.redirect('/me');
  },

  async ack(req, res) {
    needGuard(req);
    if (!isUuid(req.params.id)) throw notFound('Shift');
    await acknowledge({ org: req.org, user: req.user, id: req.params.id });
    if (isFetch(req)) return res.json({ ok: true });
    res.redirect('/me');
  },

  async openShifts(req, res) {
    needGuard(req);
    const list = await openShifts.forGuard({ org: req.org, user: req.user });
    view(res, 'open-shifts', { title: 'Open shifts', tab: 'open', list, mode: openShifts.mode(req.org) });
  },

  async requestShift(req, res) {
    needGuard(req);
    if (!isUuid(req.params.id)) throw notFound('Shift');
    await openShifts.request({ org: req.org, user: req.user, shiftId: req.params.id, note: req.body.note });
    req.flash('success', 'Request sent. The office will let you know.');
    res.redirect('/me/open-shifts');
  },

  async takeShift(req, res) {
    needGuard(req);
    if (!isUuid(req.params.id)) throw notFound('Shift');
    const r = await openShifts.take({ org: req.org, user: req.user, shiftId: req.params.id, ip: req.ip });
    if (!r.ok) {
      req.flash('danger', `You can't take this shift: ${r.issues.map((i) => i.text).join(' ')}`);
      return res.redirect('/me/open-shifts');
    }
    req.flash('success', r.warnings.length
      ? 'The shift is yours. The office will double-check it (long hours or short rest).'
      : 'The shift is yours. The office has been told.');
    res.redirect('/me');
  },

  async withdrawRequest(req, res) {
    needGuard(req);
    if (!isUuid(req.params.id)) throw notFound('Request');
    await openShifts.withdraw({ org: req.org, user: req.user, requestId: req.params.id });
    req.flash('success', 'Request withdrawn.');
    res.redirect('/me/open-shifts');
  },

  async availability(req, res, extra = {}) {
    needGuard(req);
    const rows = (await m.availability.forOrg(req.org.id).all({ guard_id: req.user.guard_id }))
      .filter((r) => !r.date || r.date >= todayIn(req.org.timezone));
    view(res.status(extra.status || 200), 'availability', { title: 'When I can\'t work', tab: 'availability', rows: rows.map((r) => ({ ...r, text: describeAvail(r, fmt) })),
      DOW, values: {}, errors: {}, pageScripts: ['/js/features/availability-form.js'], ...extra });
  },

  async addAvailability(req, res) {
    needGuard(req);
    const r = parseAvailability(req.body, req.org.timezone);
    if (r.errors) return module.exports.availability(req, res, { status: 422, values: req.body, errors: r.errors });
    await m.availability.forOrg(req.org.id).create({ ...r.row, guard_id: req.user.guard_id, created_by: req.user.id });
    req.flash('success', 'Saved. The office will see it when scheduling.');
    res.redirect('/me/availability');
  },

  async removeAvailability(req, res) {
    needGuard(req);
    if (!isUuid(req.params.id)) throw notFound('Entry');
    const repo = m.availability.forOrg(req.org.id);
    const row = await repo.find(req.params.id);
    if (!row || row.guard_id !== req.user.guard_id) throw notFound('Entry');
    await repo.remove(row.id);
    req.flash('success', 'Removed.');
    res.redirect('/me/availability');
  },

  async profile(req, res, extra = {}) {
    let guard = null; let rate = null;
    if (req.user.guard_id) {
      guard = await m.guards.forOrg(req.org.id).find(req.user.guard_id);
      rate = guardRateOn(await m.guardPayRates.forOrg(req.org.id).all({ guard_id: req.user.guard_id }), todayIn(req.org.timezone));
    }
    view(res.status(extra.status || 200), 'profile', { title: 'My profile', tab: 'profile', guard, rate, errors: {}, ...extra });
  },

  async changePassword(req, res) {
    const cur = String(req.body.current || ''); const pw = String(req.body.password || ''); const confirm = String(req.body.confirm || '');
    const errors = {};
    const u = await withOrg(req.org.id, (t) => t('users').where({ org_id: req.org.id, id: req.user.id }).first());
    if (!(await bcrypt.compare(cur, u.password_hash))) errors.current = 'That is not your current password';
    if (pw.length < 12) errors.password = 'Use at least 12 characters';
    else if (pw !== confirm) errors.confirm = 'Passwords do not match';
    if (Object.keys(errors).length) return module.exports.profile(req, res, { status: 422, errors });
    const hash = await hashPassword(pw);
    await withOrg(req.org.id, async (t) => {
      await t('users').where({ org_id: req.org.id, id: req.user.id }).update({ password_hash: hash, updated_at: t.fn.now() });
      // other devices are signed out; this one stays
      await t.raw(`DELETE FROM "session" WHERE sess->>'userId' = ? AND sid <> ?`, [req.user.id, req.sessionID]);
    });
    await audit({ orgId: req.org.id, userId: req.user.id, action: 'password.changed', ip: req.ip });
    req.flash('success', 'Password changed. Other devices were signed out.');
    res.redirect('/me/profile');
  },

  parseAvailability,
};
