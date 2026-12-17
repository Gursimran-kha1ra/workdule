'use strict';
// Office side of Phase 2: time clock review, open-shift requests, guards' availability, address lookup.
const m = require('../models');
const { authorize, can } = require('../policy');
const { isUuid } = require('../db/tenant');
const { notFound, HttpError } = require('../utils/errors');
const { addDays, todayIn } = require('../utils/time');
const timeclock = require('../services/timeclock');
const alerts = require('../services/alerts');
const hoursQueries = require('../services/hoursQueries');
const openShifts = require('../services/openShifts');
const geocoder = require('../adapters/geocoder');
const { orgSettings } = require('../config/orgDefaults');
const { withOrg } = require('../db/tenant');
const { describe: describeAvail, DOW } = require('../services/availability');
const { parseAvailability } = require('./meController');
const fmt = require('../utils/format');

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const back = (req, fallback) => {
  const ref = req.get('referer');
  try { const u = new URL(ref); return u.pathname + u.search; } catch { return fallback; }
};

async function loadGuard(req) {
  if (!isUuid(req.params.id)) throw notFound('Guard');
  const g = await m.guards.forOrg(req.org.id).find(req.params.id);
  if (!g) throw notFound('Guard');
  return g;
}

/** A box around the company's sites (about 30 km wider), so nearby addresses rank first. */
async function sitesBox(org) {
  const b = await withOrg(org.id, (t) => t('sites').where({ org_id: org.id }).whereNotNull('latitude')
    .first(t.raw('min(latitude) AS s, max(latitude) AS n, min(longitude) AS w, max(longitude) AS e')));
  if (!b || b.s == null) return null;
  return { s: Number(b.s) - 0.3, n: Number(b.n) + 0.3, w: Number(b.w) - 0.3, e: Number(b.e) + 0.3 };
}
/** Google session token from the browser: a UUID, or none (then each request is billed on its own). */
const sessionToken = (v) => (/^[0-9a-f-]{36}$/i.test(String(v || '')) ? String(v) : undefined);

/** Back to the page the form was on (same site only), else `fallback`. Express 5 has no redirect('back'). */
function safeBack(req, fallback) {
  try {
    const u = new URL(req.get('referer') || '', `${req.protocol}://${req.get('host')}`);
    if (u.host === req.get('host') && u.pathname.startsWith('/') && !u.pathname.startsWith('//')) return u.pathname + u.search;
  } catch { /* bad referer */ }
  return fallback;
}

module.exports = {
  /** Badge count and on-screen alerts (polled about every minute by public/js/features/alerts.js). */
  async attention(req, res) {
    authorize(req.user, 'timeclock.view');
    res.set('Cache-Control', 'no-store');
    res.json(await alerts.attention({ org: req.org, user: req.user }));
  },

  async askToVerify(req, res) {
    if (!isUuid(req.params.id)) throw notFound('Shift');
    await hoursQueries.ask({ org: req.org, user: req.user, shiftId: req.params.id, note: req.body.note, ip: req.ip });
    req.flash('success', 'Sent to the scheduler. You will see the answer on your dashboard.');
    res.redirect(safeBack(req, '/timeclock'));
  },

  async answerQuery(req, res) {
    if (!isUuid(req.params.id)) throw notFound('Question');
    await hoursQueries.answer({ org: req.org, user: req.user, queryId: req.params.id, text: req.body.answer, ip: req.ip });
    req.flash('success', 'Answer sent to payroll.');
    res.redirect(safeBack(req, '/dashboard'));
  },

  async confirmPickup(req, res) {
    if (!isUuid(req.params.id)) throw notFound('Shift');
    await openShifts.confirmPickup({ org: req.org, user: req.user, shiftId: req.params.id, ip: req.ip });
    req.flash('success', 'Confirmed.');
    res.redirect('/requests');
  },

  async unassignPickup(req, res) {
    if (!isUuid(req.params.id)) throw notFound('Shift');
    const r = await openShifts.unassign({ org: req.org, user: req.user, shiftId: req.params.id, reason: req.body.reason, ip: req.ip });
    req.flash('warning', `Unassigned: the shift is open again. Send ${r.guard.name} the message below.`);
    res.redirect('/messages');
  },

  async timeclock(req, res) {
    authorize(req.user, 'timeclock.view');
    const today = todayIn(req.org.timezone);
    const from = isDate(req.query.from) ? req.query.from : addDays(today, -1);
    let to = isDate(req.query.to) ? req.query.to : today;
    if (to < from) to = from;
    if (to > addDays(from, 31)) to = addDays(from, 31);
    const filter = req.query.show === 'all' ? 'all' : 'review';
    const rows = await timeclock.review({ org: req.org, user: req.user, from, to, filter });
    res.render('pages/office/timeclock', { title: 'Time clock', rows, from, to, filter, orgTimeclock: orgSettings(req.org).timeclock });
  },

  async approve(req, res) {
    if (!isUuid(req.params.id)) throw notFound('Shift');
    await timeclock.approve({ org: req.org, user: req.user, shiftId: req.params.id, mode: req.body.mode === 'scheduled' ? 'scheduled' : 'actual', ip: req.ip });
    req.flash('success', req.body.mode === 'scheduled' ? 'Approved: pays the scheduled times.' : 'Approved: pays the clocked times.');
    res.redirect(back(req, '/timeclock'));
  },

  async approveOffApp(req, res) {
    const isD = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
    if (!isD(req.body.from) || !isD(req.body.to)) throw new HttpError(422, 'Choose the dates.');
    const n = await timeclock.approveOffAppScheduled({ org: req.org, user: req.user, from: req.body.from, to: req.body.to, ip: req.ip });
    req.flash('success', `Approved ${n} shift${n === 1 ? '' : 's'} at the scheduled times.`);
    res.redirect(back(req, '/timeclock'));
  },

  async correct(req, res) {
    if (!isUuid(req.params.id)) throw notFound('Shift');
    await timeclock.correct({ org: req.org, user: req.user, shiftId: req.params.id, clockIn: req.body.clock_in, clockOut: req.body.clock_out, reason: req.body.reason, ip: req.ip });
    req.flash('success', 'Times corrected and approved.');
    res.redirect(back(req, '/timeclock'));
  },

  async noShow(req, res) {
    if (!isUuid(req.params.id)) throw notFound('Shift');
    await timeclock.noShow({ org: req.org, user: req.user, shiftId: req.params.id, ip: req.ip });
    req.flash('success', 'Marked as no-show (pays 0 h).');
    res.redirect(back(req, '/timeclock'));
  },

  async requests(req, res) {
    authorize(req.user, 'requests.decide');
    const [rows, pickups] = await Promise.all([openShifts.forOffice({ org: req.org, user: req.user }), openShifts.pickupsForOffice({ org: req.org, user: req.user })]);
    res.render('pages/office/requests', { title: 'Open shifts', rows, pickups, mode: openShifts.mode(req.org) });
  },

  async approveRequest(req, res) {
    if (!isUuid(req.params.id)) throw notFound('Request');
    await openShifts.decide({ org: req.org, user: req.user, requestId: req.params.id, approve: true, ip: req.ip });
    req.flash('success', 'Shift given to the guard. They are told when you next publish.');
    res.redirect('/requests');
  },

  async declineRequest(req, res) {
    if (!isUuid(req.params.id)) throw notFound('Request');
    await openShifts.decide({ org: req.org, user: req.user, requestId: req.params.id, approve: false, ip: req.ip });
    req.flash('success', 'Request declined.');
    res.redirect('/requests');
  },

  async guardAvailability(req, res, extra = {}) {
    authorize(req.user, 'availability.view');
    const guard = await loadGuard(req);
    const rows = (await m.availability.forOrg(req.org.id).all({ guard_id: guard.id })).filter((r) => !r.date || r.date >= todayIn(req.org.timezone));
    res.status(extra.status || 200).render('pages/office/availability', {
      title: `Availability: ${guard.name}`, guard, rows: rows.map((r) => ({ ...r, text: describeAvail(r, fmt) })), DOW, values: {}, errors: {},
      canManage: can(req.user, 'availability.manage'), pageScripts: ['/js/features/availability-form.js'], ...extra,
    });
  },

  async addGuardAvailability(req, res) {
    authorize(req.user, 'availability.manage');
    const guard = await loadGuard(req);
    const r = parseAvailability(req.body, req.org.timezone);
    if (r.errors) return module.exports.guardAvailability(req, res, { status: 422, values: req.body, errors: r.errors });
    await m.availability.forOrg(req.org.id).create({ ...r.row, guard_id: guard.id, created_by: req.user.id });
    req.flash('success', 'Saved.');
    res.redirect(`/guards/${guard.id}/availability`);
  },

  async removeGuardAvailability(req, res) {
    authorize(req.user, 'availability.manage');
    const guard = await loadGuard(req);
    if (!isUuid(req.params.availId)) throw notFound('Entry');
    const repo = m.availability.forOrg(req.org.id);
    const row = await repo.find(req.params.availId);
    if (!row || row.guard_id !== guard.id) throw notFound('Entry');
    await repo.remove(row.id);
    req.flash('success', 'Removed.');
    res.redirect(`/guards/${guard.id}/availability`);
  },

  /** JSON: address -> coordinates, for the site form's "Find from address" button. */
  async geocode(req, res) {
    authorize(req.user, 'sites.manage');
    const address = String(req.body.address || '').trim();
    if (address.length < 5) throw new HttpError(422, 'Type the full address first.');
    const cfg = orgSettings(req.org).addressSearch || {};
    try {
      const results = await geocoder.forOrg(req.org).search(address, { countryCodes: cfg.countryCodes, box: await sitesBox(req.org), limit: 5 });
      if (!results.length) return res.status(404).json({ error: 'No matching address. Add the city (e.g. "88 Pacific Blvd, Vancouver"), use "My current location" at the site, or place the pin on the map.' });
      res.json({ results });
    } catch (e) {
      res.status(502).json({ error: `Address lookup is not available right now (${e.message}). Use "My current location" or the map.` });
    }
  },

  /** Google address suggestions while typing (google_maps module). The key stays on the server. */
  async placeSuggest(req, res) {
    authorize(req.user, 'sites.manage');
    if (!geocoder.googleFor(req.org)) return res.status(404).json({ error: 'Address suggestions are not switched on for your company.' });
    const input = String(req.body.input || '').trim().slice(0, 200);
    if (input.length < 3) return res.json({ suggestions: [] });
    const cfg = orgSettings(req.org).addressSearch || {};
    try {
      const suggestions = await geocoder.forOrg(req.org).suggest(input, { sessionToken: sessionToken(req.body.session), countryCodes: cfg.countryCodes, box: await sitesBox(req.org) });
      res.json({ suggestions: suggestions.slice(0, 5) });
    } catch (e) {
      res.status(502).json({ error: `Address suggestions are not available right now (${e.message}). Use "Find from address" or the map.` });
    }
  },

  /** Coordinates of the suggestion the person picked (ends the Google session). */
  async placeDetails(req, res) {
    authorize(req.user, 'sites.manage');
    if (!geocoder.googleFor(req.org)) return res.status(404).json({ error: 'Address suggestions are not switched on for your company.' });
    const placeId = String(req.body.placeId || '');
    if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) throw new HttpError(422, 'Pick an address from the list.');
    try {
      res.json({ result: await geocoder.forOrg(req.org).details(placeId, { sessionToken: sessionToken(req.body.session) }) });
    } catch (e) {
      res.status(502).json({ error: `Could not get that address's location (${e.message}).` });
    }
  },
};
