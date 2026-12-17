'use strict';
// Shift editor. Every action works two ways:
//   - from the grid via fetch (header X-Requested-With: fetch): returns the editor fragment or JSON
//   - as plain pages and form posts (no JavaScript, and what the tests use)
const m = require('../models');
const { withOrg, isUuid } = require('../db/tenant');
const { can, authorize } = require('../policy');
const { notFound, HttpError } = require('../utils/errors');
const { saveShift, removeShift } = require('../services/shifts');
const { guardRateOn } = require('../services/rates');
const { orgSettings } = require('../config/orgDefaults');
const { addDays, todayIn } = require('../utils/time');
const { roleLabel } = require('../config/roles');
const { audit } = require('../services/audit');

const isFetch = (req) => req.get('x-requested-with') === 'fetch';
const backTo = (date) => `/schedule?week=${date}`;

async function loadShift(req) {
  if (!isUuid(req.params.id)) throw notFound('Shift');
  const s = await m.shifts.forOrg(req.org.id).find(req.params.id);
  if (!s) throw notFound('Shift');
  return s;
}

/** Everything the editor needs: options, post orders, history, and (admins only) rate data. */
async function editorData(req, shift) {
  const orgId = req.org.id;
  const showRates = can(req.user, 'rates.view');
  return withOrg(orgId, async (t) => {
    const sites = await t('sites').where({ 'sites.org_id': orgId }).join('clients', 'clients.id', 'sites.client_id')
      .select('sites.id', 'sites.name', 'sites.active', 'sites.post_orders', 'sites.pay_rate', 'sites.bill_rate', 'clients.name as client_name')
      .orderBy('sites.name');
    const positions = await t('positions').where({ org_id: orgId }).orderBy(['sort', 'name']);
    const guards = await t('guards').where({ org_id: orgId }).orderBy('name');
    const teams = await t('teams').where({ org_id: orgId }).orderBy(['sort', 'name']);
    let notes = []; let tasks = []; let history = [];
    if (shift?.id) {
      notes = await t('shift_notes').where({ 'shift_notes.org_id': orgId, shift_id: shift.id })
        .leftJoin('users', 'users.id', 'shift_notes.user_id').select('shift_notes.*', 'users.name as user_name').orderBy('shift_notes.created_at');
      tasks = await t('shift_tasks').where({ org_id: orgId, shift_id: shift.id }).orderBy(['sort', 'created_at']);
      history = await t('shift_events').where({ 'shift_events.org_id': orgId, shift_id: shift.id })
        .leftJoin('users', 'users.id', 'shift_events.user_id').select('shift_events.*', 'users.name as user_name', 'users.role as user_role')
        .orderBy('shift_events.created_at', 'desc');
    }
    let rateData = null;
    if (showRates) {
      const rates = await t('guard_pay_rates').where({ org_id: orgId });
      const date = shift?.date || todayIn(req.org.timezone);
      rateData = {
        sites: Object.fromEntries(sites.map((s) => [s.id, { pay: s.pay_rate, bill: s.bill_rate }])),
        guards: Object.fromEntries(guards.map((g) => [g.id, guardRateOn(rates.filter((r) => r.guard_id === g.id), date)])),
      };
    }
    // Editable sites for supervisors are only their own.
    const siteOptions = sites.filter((s) => (s.active || s.id === shift?.site_id) && can(req.user, 'shifts.edit', { site_id: s.id }));
    return { sites: siteOptions, positions, guards, teams, notes, tasks, history, rateData, showRates };
  });
}

function defaults(req) {
  const d = orgSettings(req.org).defaultShift;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : todayIn(req.org.timezone);
  return {
    date, start_time: d.start, end_time: d.end, break_min: d.break_min,
    guard_id: isUuid(req.query.guard_id) ? req.query.guard_id : null,
    site_id: isUuid(req.query.site_id) ? req.query.site_id : null,
  };
}

async function render(req, res, { shift, values, errors = {}, issues = [], needsConfirm = false, status = 200 }) {
  const data = await editorData(req, shift);
  if (!values.site_id && data.sites.length === 1) values.site_id = data.sites[0].id;
  const locals = {
    title: shift ? 'Edit shift' : 'Add shift', shift, values, errors, issues, needsConfirm, ...data, roleLabel,
    readOnly: shift ? !can(req.user, 'shifts.edit', shift) || shift.status === 'cancelled' : false,
    backHref: backTo(values.date || shift?.date),
  };
  if (isFetch(req)) return res.status(status).render('pages/shifts/editor', { ...locals, layout: false, fragment: true });
  res.status(status).render('pages/shifts/page', { ...locals, fragment: false, pageScripts: ['/js/features/shift-editor.js'] });
}

module.exports = {
  async newForm(req, res) {
    authorize(req.user, 'shifts.edit');
    let values = defaults(req);
    if (isUuid(req.query.from)) { // duplicate
      const src = await m.shifts.forOrg(req.org.id).find(req.query.from);
      if (src) {
        values = { ...src, id: undefined, date: req.query.date || addDays(src.date, 1), start_time: String(src.start_time).slice(0, 5), end_time: String(src.end_time).slice(0, 5) };
      }
    }
    await render(req, res, { shift: null, values });
  },

  async editForm(req, res) {
    const shift = await loadShift(req);
    await render(req, res, { shift, values: { ...shift, start_time: String(shift.start_time).slice(0, 5), end_time: String(shift.end_time).slice(0, 5) } });
  },

  async save(req, res) {
    authorize(req.user, 'shifts.edit');
    const shift = req.params.id ? await loadShift(req) : null;
    const result = await saveShift({ org: req.org, user: req.user, id: shift?.id, input: req.body, confirm: req.body.confirm === '1' });
    if (!result.ok) {
      return render(req, res, {
        shift, values: { ...shift, ...req.body }, errors: result.errors || {}, issues: result.issues || [],
        needsConfirm: Boolean(result.needsConfirm), status: result.needsConfirm ? 409 : 422,
      });
    }
    const msg = `Shift ${shift ? 'updated' : 'added as a draft'}.${shift?.status === 'published' ? ' The guard will be told when you publish.' : ''}`;
    if (isFetch(req)) return res.json({ ok: true, id: result.shift.id, date: result.shift.date, message: msg });
    req.flash('success', msg);
    res.redirect(backTo(result.shift.date));
  },

  async remove(req, res) {
    authorize(req.user, 'shifts.edit');
    const shift = await loadShift(req);
    const { action } = await removeShift({ org: req.org, user: req.user, id: shift.id });
    const msg = action === 'deleted' ? 'Draft shift deleted.' : action === 'cancelled' ? 'Shift cancelled. The guard will be told when you publish.' : 'Nothing to change.';
    if (isFetch(req)) return res.json({ ok: true, action, message: msg });
    req.flash('success', msg);
    res.redirect(backTo(shift.date));
  },

  async addNote(req, res) {
    authorize(req.user, 'shifts.edit');
    const shift = await loadShift(req);
    if (!can(req.user, 'shifts.edit', shift)) throw new HttpError(403, 'You can only edit shifts at your own sites.');
    const body = String(req.body.body || '').trim().slice(0, 4000);
    if (!body) throw new HttpError(422, 'Write a note first.');
    await m.shiftNotes.forOrg(req.org.id).create({ shift_id: shift.id, user_id: req.user.id, body });
    if (isFetch(req)) return res.json({ ok: true });
    res.redirect(`/shifts/${shift.id}/edit#notes`);
  },

  async addTask(req, res) {
    authorize(req.user, 'shifts.edit');
    const shift = await loadShift(req);
    if (!can(req.user, 'shifts.edit', shift)) throw new HttpError(403, 'You can only edit shifts at your own sites.');
    const text = String(req.body.text || '').trim().slice(0, 500);
    if (!text) throw new HttpError(422, 'Write the task first.');
    await m.shiftTasks.forOrg(req.org.id).create({ shift_id: shift.id, text });
    if (isFetch(req)) return res.json({ ok: true });
    res.redirect(`/shifts/${shift.id}/edit#tasks`);
  },

  async toggleTask(req, res) {
    authorize(req.user, 'shifts.edit');
    const shift = await loadShift(req);
    if (!can(req.user, 'shifts.edit', shift)) throw new HttpError(403, 'You can only edit shifts at your own sites.');
    if (!isUuid(req.params.taskId)) throw notFound('Task');
    const repo = m.shiftTasks.forOrg(req.org.id);
    const task = await repo.find(req.params.taskId);
    if (!task || task.shift_id !== shift.id) throw notFound('Task');
    const done = !task.done;
    await repo.update(task.id, { done, done_by: done ? req.user.id : null, done_at: done ? new Date() : null });
    await audit({ orgId: req.org.id, userId: req.user.id, action: `shift_task.${done ? 'done' : 'undone'}`, entity: 'shift_tasks', entityId: task.id });
    if (isFetch(req)) return res.json({ ok: true, done });
    res.redirect(`/shifts/${shift.id}/edit#tasks`);
  },
};
