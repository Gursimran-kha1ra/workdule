'use strict';
// Schedule-level actions: publish (preview -> publish -> messages), copy week, manager summary.
const m = require('../models');
const { authorize } = require('../policy');
const { resolveWeek, analyse } = require('../services/schedule');
const publishSvc = require('../services/publish');
const { copyWeek } = require('../services/shifts');
const { generateFromRequirements } = require('../services/generate');
const { summaryText } = require('../services/summary');
const { addDays } = require('../utils/time');
const { isUuid } = require('../db/tenant');
const { HttpError } = require('../utils/errors');

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');

module.exports = {
  async publishPreview(req, res) {
    authorize(req.user, 'shifts.publish');
    const wk = resolveWeek(req.org, req.query.week);
    const p = await publishSvc.preview({ org: req.org, user: req.user, from: wk.start, to: wk.end });
    const { issues } = await analyse(req.org, wk.start, wk.end);
    const guards = p.guardIds.length ? (await m.guards.forOrg(req.org.id).all()).filter((g) => p.guardIds.includes(g.id)) : [];
    res.render('pages/schedule/publish', {
      title: 'Publish schedule', ...wk, drafts: p.drafts.length, changes: new Set(p.events.map((e) => e.shift_id)).size,
      guards, issues: issues.filter((i) => i.severity !== 'info'), openCount: issues.filter((i) => i.kind === 'open').length,
      layout: req.get('x-requested-with') === 'fetch' ? false : 'layouts/app',
    });
  },

  async publish(req, res) {
    authorize(req.user, 'shifts.publish');
    if (!isDate(req.body.week)) throw new HttpError(422, 'Choose a week.');
    const wk = resolveWeek(req.org, req.body.week);
    const r = await publishSvc.publish({ org: req.org, user: req.user, from: wk.start, to: wk.end, baseUrl: `${req.protocol}://${req.get('host')}` });
    req.flash('success', `Published ${r.published} shift${r.published === 1 ? '' : 's'}${r.changed ? ` and ${r.changed} change${r.changed === 1 ? '' : 's'}` : ''}. ${r.messages.length} guard message${r.messages.length === 1 ? '' : 's'} ready.`);
    res.redirect(r.messages.length ? `/messages?batch=${r.batch}` : `/schedule?week=${wk.start}`);
  },

  async copyWeek(req, res) {
    authorize(req.user, 'shifts.edit');
    if (!isDate(req.body.from) || !isDate(req.body.to)) throw new HttpError(422, 'Choose both weeks.');
    const from = resolveWeek(req.org, req.body.from).start;
    const to = resolveWeek(req.org, req.body.to).start;
    if (from === to) throw new HttpError(422, 'Pick a different week to copy into.');
    const r = await copyWeek({ org: req.org, user: req.user, fromStart: from, toStart: to });
    req.flash('success', `Copied ${r.copied} shift${r.copied === 1 ? '' : 's'} as drafts${r.skipped ? `; ${r.skipped} already there` : ''}${r.notAllowed ? `; ${r.notAllowed} at sites you don't manage` : ''}.`);
    res.redirect(`/schedule?week=${to}`);
  },

  /** One click: open draft shifts for every client requirement in the week that isn't planned yet. */
  async generate(req, res) {
    authorize(req.user, 'shifts.generate');
    const wk = resolveWeek(req.org, req.body.week);
    const r = await generateFromRequirements({ org: req.org, user: req.user, from: wk.start, to: wk.end, ip: req.ip });
    if (!r.requirements) req.flash('warning', 'No client requirements for this week. The account manager adds them under Coverage → Client requirements.');
    else if (!r.created) req.flash('success', `Everything is already planned: ${r.alreadyPlanned} requirement slot${r.alreadyPlanned === 1 ? '' : 's'} covered.`);
    else req.flash('success', `Created ${r.created} open draft shift${r.created === 1 ? '' : 's'} from client requirements${r.alreadyPlanned ? ` (${r.alreadyPlanned} already planned)` : ''}. Assign a guard to each, then publish.`);
    res.redirect(`/schedule?week=${wk.start}`);
  },

  async summary(req, res) {
    authorize(req.user, 'schedule.view');
    const wk = resolveWeek(req.org, req.query.from);
    const from = isDate(req.query.from) ? req.query.from : wk.start;
    let to = isDate(req.query.to) ? req.query.to : addDays(from, 0);
    if (to < from) to = from;
    if (to > addDays(from, 30)) to = addDays(from, 30);
    const siteId = isUuid(req.query.site) ? req.query.site : null;
    const shifts = (await m.shifts.forOrg(req.org.id).between(from, to)).filter((s) => !siteId || s.site_id === siteId);
    const sites = await m.sites.forOrg(req.org.id).all();
    res.render('pages/schedule/summary', {
      title: 'Coverage summary', from, to, siteId, sites, text: summaryText(req.org, from, to, shifts),
      pageScripts: ['/js/features/copy.js'],
    });
  },
};
