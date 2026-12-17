'use strict';
// Thin controllers: read request -> call service -> render view.
const { weekGrid, resolveWeek } = require('../services/schedule');
const alerts = require('../services/alerts');
const hoursQueries = require('../services/hoursQueries');
const generate = require('../services/generate');
const payroll = require('../services/payroll');
const publishSvc = require('../services/publish');
const { can } = require('../policy');
const { addDays, todayIn } = require('../utils/time');
const m = require('../models');

module.exports = {
  /**
   * One dashboard, built from what the user may do (never from role names):
   *   operations (shifts.edit): week KPIs, missed clock-ins, picked-up shifts, payroll questions,
   *                             one-click drafts from requirements
   *   payroll    (payroll.view): the cycle to pay, approvals outstanding, questions and answers
   *   clients    (clients.manage): requirements ahead, coverage gaps, sites missing rates or a location
   */
  async dashboard(req, res) {
    const u = req.user;
    const show = { ops: can(u, 'shifts.edit'), payroll: can(u, 'payroll.view'), clients: can(u, 'clients.manage') };
    if (!show.ops && !show.payroll && !show.clients) show.ops = true; // read-only office users see the week
    const data = (show.ops || show.clients) ? await weekGrid(req.org, req.query.week, u) : resolveWeek(req.org, req.query.week);
    const extra = {};
    if (show.ops) {
      const [att, questions, gen] = await Promise.all([
        alerts.attention({ org: req.org, user: u }),
        can(u, 'hours.answer') ? hoursQueries.list({ org: req.org, user: u }) : [],
        can(u, 'shifts.generate') ? generate.plan({ org: req.org, from: data.start, to: data.end }) : null,
      ]);
      Object.assign(extra, { attention: att, questions, toGenerate: gen ? gen.missing.length : 0 });
    }
    if (show.payroll) {
      const [report, asked, answered] = await Promise.all([
        payroll.cycleReport({ org: req.org }),
        hoursQueries.list({ org: req.org, user: u }),
        hoursQueries.list({ org: req.org, user: u, open: false, limit: 10 }),
      ]);
      Object.assign(extra, { payReport: report, asked, answered, payrollFull: payroll.isFull(req.org) });
    }
    if (show.clients) {
      const [sites, upcoming] = await Promise.all([
        m.sites.forOrg(req.org.id).all(),
        m.requirements.forOrg(req.org.id).between(todayIn(req.org.timezone), addDays(todayIn(req.org.timezone), 13)),
      ]);
      const active = sites.filter((x) => x.active);
      Object.assign(extra, {
        clientsInfo: {
          sites: active.length,
          noBill: active.filter((x) => x.bill_rate == null),
          noPay: active.filter((x) => x.pay_rate == null),
          noLocation: active.filter((x) => x.latitude == null),
          upcoming: upcoming.length,
          upcomingSlots: upcoming.reduce((n, r) => n + r.guards_needed, 0),
        },
      });
    }
    res.render('pages/dashboard/index', {
      title: 'Dashboard', ...data, ...extra, show, prevWeek: addDays(data.start, -7), nextWeek: addDays(data.start, 7),
      pageScripts: ['/js/features/dashboard.js'],
    });
  },

  async schedule(req, res) {
    const data = await weekGrid(req.org, req.query.week, req.user);
    let toPublish = 0;
    if (can(req.user, 'shifts.publish')) {
      const p = await publishSvc.preview({ org: req.org, user: req.user, from: data.start, to: data.end });
      toPublish = p.drafts.length + new Set(p.events.map((e) => e.shift_id)).size;
    }
    res.render('pages/schedule/week', {
      title: 'Schedule', ...data, toPublish, prevWeek: addDays(data.start, -7), nextWeek: addDays(data.start, 7),
      pageScripts: ['/js/features/schedule-grid.js', '/js/features/shift-editor.js'],
    });
  },

};
