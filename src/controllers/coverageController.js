'use strict';
// Client requirements (what the client asked for) and the coverage page (requirements vs. guards on site).
const { z } = require('zod');
const m = require('../models');
const { authorize, can } = require('../policy');
const { withOrg, isUuid } = require('../db/tenant');
const { notFound } = require('../utils/errors');
const { coverage } = require('../services/coverage');
const { resolveWeek } = require('../services/schedule');
const { addDays, isoWeekday, epochToLocal } = require('../utils/time');
const { audit } = require('../services/audit');
const f = require('../validators/fields');

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/, 'Use HH:MM');
const MAX_DAYS = 92;

const rangeSchema = z.object({
  site_id: f.ref(),
  date_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a start date'),
  date_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose an end date'),
  weekdays: z.preprocess((v) => (v == null ? ['1', '2', '3', '4', '5', '6', '7'] : [].concat(v)), z.array(z.enum(['1', '2', '3', '4', '5', '6', '7'])).min(1, 'Pick at least one day')),
  start_time: TIME,
  end_time: TIME,
  guards_needed: f.int(1, 50, 1),
  position_id: f.optRef(),
  label: f.optText(80),
}).refine((v) => v.date_to >= v.date_from, { path: ['date_to'], message: 'End date is before the start date' })
  .refine((v) => (Date.parse(v.date_to) - Date.parse(v.date_from)) / 86400000 < MAX_DAYS, { path: ['date_to'], message: `At most ${MAX_DAYS} days at once` });

const editSchema = z.object({ start_time: TIME, end_time: TIME, guards_needed: f.int(1, 50, 1), position_id: f.optRef(), label: f.optText(80), notes: f.optText(1000) });

/** The position must belong to this organization (an id from another company is ignored). */
async function checkPosition(orgId, id) {
  if (!id) return null;
  const p = await m.positions.forOrg(orgId).find(id);
  return p ? p.id : null;
}
const positionOptions = async (orgId) => (await m.positions.forOrg(orgId).all()).filter((p) => p.active).map((p) => ({ value: p.id, label: p.name }));

function range(req) {
  const wk = resolveWeek(req.org, req.query.from);
  const from = isDate(req.query.from) ? req.query.from : wk.start;
  let to = isDate(req.query.to) ? req.query.to : addDays(from, 6);
  if (to < from) to = from;
  if (to > addDays(from, MAX_DAYS)) to = addDays(from, MAX_DAYS);
  return { from, to };
}

async function renderList(req, res, { values = {}, errors = {}, status = 200 } = {}) {
  const { from, to } = range(req);
  const siteId = isUuid(req.query.site) ? req.query.site : null;
  const [rows, sites, positions] = await Promise.all([m.requirements.forOrg(req.org.id).between(from, to, siteId), m.sites.forOrg(req.org.id).all(), positionOptions(req.org.id)]);
  res.status(status).render('pages/coverage/requirements', {
    title: 'Client requirements', rows, sites, positions, from, to, siteId, values, errors, canManage: can(req.user, 'requirements.manage'),
    canGenerate: can(req.user, 'shifts.generate'),
  });
}

module.exports = {
  async coverage(req, res) {
    authorize(req.user, 'coverage.view');
    const { from, to } = range(req);
    const sites = await m.sites.forOrg(req.org.id).all();
    const siteId = isUuid(req.query.site) ? req.query.site : sites.find((s) => s.active)?.id;
    const [requirements, shifts] = await Promise.all([
      m.requirements.forOrg(req.org.id).between(addDays(from, -1), to, siteId),
      m.shifts.forOrg(req.org.id).between(addDays(from, -1), addDays(to, 1)),
    ]);
    const tz = req.org.timezone;
    const { segments, gaps } = coverage({ requirements, shifts: shifts.filter((s) => s.site_id === siteId), sites, tz, from, to });
    const guards = new Map((await m.guards.forOrg(req.org.id).all()).map((g) => [g.id, g.name]));
    const view = (s) => ({ ...s, startL: epochToLocal(s.start, tz), endL: epochToLocal(s.end, tz), names: s.guardIds.map((id) => guards.get(id)).join(', ') });
    res.render('pages/coverage/index', {
      title: 'Coverage', from, to, sites, siteId, requirementsCount: requirements.length,
      segments: segments.filter((s) => s.need > 0 || s.have > 0).map(view), gaps: gaps.map(view),
    });
  },

  async list(req, res) {
    authorize(req.user, 'requirements.view');
    await renderList(req, res);
  },

  /** Add the same requirement for every chosen weekday in a date range. */
  async addRange(req, res) {
    authorize(req.user, 'requirements.manage');
    const parsed = rangeSchema.safeParse(req.body);
    if (!parsed.success) {
      return renderList(req, res, { values: req.body, errors: Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])), status: 422 });
    }
    const v = parsed.data;
    const site = await m.sites.forOrg(req.org.id).find(v.site_id);
    if (!site) return renderList(req, res, { values: req.body, errors: { site_id: 'Choose a site' }, status: 422 });
    const positionId = await checkPosition(req.org.id, v.position_id);
    const days = new Set(v.weekdays.map(Number));
    const rows = [];
    for (let d = v.date_from; d <= v.date_to; d = addDays(d, 1)) {
      if (days.has(isoWeekday(d))) {
        rows.push({ org_id: req.org.id, site_id: v.site_id, date: d, start_time: v.start_time.slice(0, 5), end_time: v.end_time.slice(0, 5), guards_needed: v.guards_needed, label: v.label, position_id: positionId });
      }
    }
    await withOrg(req.org.id, (t) => (rows.length ? t('requirements').insert(rows) : null));
    await audit({ orgId: req.org.id, userId: req.user.id, action: 'requirements.create', entity: 'requirements', meta: { count: rows.length, site: v.site_id, from: v.date_from, to: v.date_to } });
    req.flash('success', `Added ${rows.length} requirement${rows.length === 1 ? '' : 's'}.`);
    res.redirect(`/requirements?from=${v.date_from}&to=${v.date_to}`);
  },

  async editForm(req, res) {
    authorize(req.user, 'requirements.manage');
    if (!isUuid(req.params.id)) throw notFound('Requirement');
    const row = await m.requirements.forOrg(req.org.id).find(req.params.id);
    if (!row) throw notFound('Requirement');
    res.render('pages/coverage/requirement-edit', { title: 'Edit requirement', row, positions: await positionOptions(req.org.id), values: { ...row, start_time: String(row.start_time).slice(0, 5), end_time: String(row.end_time).slice(0, 5) }, errors: {} });
  },

  async update(req, res) {
    authorize(req.user, 'requirements.manage');
    if (!isUuid(req.params.id)) throw notFound('Requirement');
    const repo = m.requirements.forOrg(req.org.id);
    const row = await repo.find(req.params.id);
    if (!row) throw notFound('Requirement');
    const parsed = editSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).render('pages/coverage/requirement-edit', { title: 'Edit requirement', row, positions: await positionOptions(req.org.id), values: req.body, errors: Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])) });
    }
    await repo.update(row.id, { ...parsed.data, position_id: await checkPosition(req.org.id, parsed.data.position_id), start_time: parsed.data.start_time.slice(0, 5), end_time: parsed.data.end_time.slice(0, 5) });
    req.flash('success', 'Requirement saved.');
    res.redirect(`/requirements?from=${row.date}&to=${row.date}`);
  },

  async remove(req, res) {
    authorize(req.user, 'requirements.manage');
    if (!isUuid(req.params.id)) throw notFound('Requirement');
    const repo = m.requirements.forOrg(req.org.id);
    const row = await repo.find(req.params.id);
    if (!row) throw notFound('Requirement');
    await repo.remove(row.id);
    req.flash('success', 'Requirement deleted.');
    res.redirect(`/requirements?from=${row.date}&to=${addDays(row.date, 6)}`);
  },
};
