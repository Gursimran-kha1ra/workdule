'use strict';
// Payroll (mode "message_owner"): hours per guard per pay cycle, overtime and pay estimates,
// and the WhatsApp messages (owner summary + one hours message per guard).
const m = require('../models');
const { authorize } = require('../policy');
const { HttpError } = require('../utils/errors');
const payroll = require('../services/payroll');
const { cycleFor } = require('../services/payCycles');
const { orgSettings } = require('../config/orgDefaults');
const { normalizePhone } = require('../adapters/messaging');
const { addDays } = require('../utils/time');
const { audit } = require('../services/audit');
const { clearOrgCache } = require('../middleware/tenant');
const db = require('../db/knex');
const payrollExport = require('../services/payrollExport');
const { formatKeys, formatFor } = require('../adapters/payrollExport');

// Export formats need rates.view when the company runs the full payroll module (pay amounts).
const canExport = (req) => { authorize(req.user, 'payroll.view'); if (payroll.isFull(req.org)) authorize(req.user, 'rates.view'); };

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const isUuid = (v) => /^[0-9a-f-]{36}$/i.test(v || '');

module.exports = {
  async index(req, res) {
    authorize(req.user, 'payroll.view');
    const report = await payroll.cycleReport({ org: req.org, date: req.query.cycle });
    const { cycle } = report;
    const prev = cycleFor(addDays(cycle.start, -1), req.org.pay_cycle).start;
    const next = cycleFor(addDays(cycle.end, 1), req.org.pay_cycle).start;
    const batch = isUuid(req.query.batch) ? req.query.batch : null;
    const messages = batch ? (await m.messageLogs.forOrg(req.org.id).recent({ batch })).reverse() : [];
    for (const r of messages) {
      if (r.kind === 'pay_summary' || r.kind === 'hours_summary') r.label = orgSettings(req.org).payroll.ownerName ? `Owner (${orgSettings(req.org).payroll.ownerName})` : 'Owner';
      if (r.kind === 'hours_export') r.label = `Hours file (${formatFor(r.response?.format).label})`;
    }
    res.render('pages/payroll/index', {
      title: 'Payroll', report, prev, next, messages, batch, payrollSettings: orgSettings(req.org).payroll, full: payroll.isFull(req.org),
      exportFormats: formatKeys().map((k) => ({ key: k, label: formatFor(k).label })), defaultFormat: orgSettings(req.org).payroll.exportFormat || 'csv',
      pageScripts: ['/js/features/messages.js', '/js/features/copy.js'],
    });
  },

  async prepare(req, res) {
    authorize(req.user, 'payroll.view');
    if (!isDate(req.body.cycle)) throw new HttpError(422, 'Choose the pay cycle.');
    const ticked = (name) => [].concat(req.body[name] || []).includes('true');
    if (!ticked('guards') && !ticked('owner')) {
      req.flash('warning', 'Tick at least one: the guards\' hours messages or the owner summary.');
      return res.redirect(`/payroll?cycle=${req.body.cycle}`);
    }
    const r = await payroll.prepareMessages({ org: req.org, user: req.user, date: req.body.cycle, ip: req.ip, guards: ticked('guards'), owner: ticked('owner') });
    req.flash('success', `${r.messages.length} message${r.messages.length === 1 ? '' : 's'} ready. Open each one in WhatsApp to send it.`);
    res.redirect(`/payroll?cycle=${r.report.cycle.start}&batch=${r.batch}#messages`);
  },

  /** Creates one hours file and sends it by WhatsApp link or email, or keeps it when email is not set up. */
  async exportHours(req, res) {
    canExport(req);
    if (!isDate(req.body.cycle)) throw new HttpError(422, 'Choose the pay cycle.');
    const format = String(req.body.format || '');
    if (!formatKeys().includes(format)) throw new HttpError(422, 'Choose a file format.');
    const channel = req.body.channel === 'email' ? 'email' : 'whatsapp';
    const to = String(req.body.to || '').trim().slice(0, 120);
    const r = await payrollExport.createExport({ org: req.org, user: req.user, ip: req.ip, date: req.body.cycle, format, channel, to });
    const cycleQs = `cycle=${r.row.response.cycle.start}&batch=${r.batch}#messages`;
    if (r.status === 'no_recipient') req.flash('danger', channel === 'email' ? 'That email address does not look right.' : 'That WhatsApp number does not look right.');
    else if (r.status === 'too_long') req.flash('warning', 'This file is too long for a WhatsApp message. Send it by email, or download it and attach it in WhatsApp.');
    else if (r.status === 'not_configured') req.flash('warning', 'Email is not set up yet, so nothing was sent. Download the file below and send it yourself.');
    else if (r.status === 'sent') req.flash('success', 'Hours file emailed.');
    else req.flash('success', 'Hours file ready. Open WhatsApp below to send it.');
    res.redirect(`/payroll?${cycleQs}`);
  },

  /** Downloads the hours file for a cycle in a chosen format (nothing is sent). */
  async downloadHours(req, res) {
    canExport(req);
    if (!isDate(req.query.cycle)) throw new HttpError(422, 'Choose the pay cycle.');
    const format = formatKeys().includes(req.query.format) ? req.query.format : 'csv';
    const report = await payroll.cycleReport({ org: req.org, date: req.query.cycle });
    const f = formatFor(format);
    const filename = `hours-${req.org.slug}-${report.cycle.start}-to-${report.cycle.end}.${f.ext}`;
    res.set('Content-Type', `${f.mime}; charset=utf-8`);
    res.set('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(f.build(report, { pay: payroll.isFull(req.org) }));
  },

  /** Owner's WhatsApp number and name, kept in the organization's settings. */
  async saveSettings(req, res) {
    authorize(req.user, 'payroll.view');
    const phone = String(req.body.owner_phone || '').trim().slice(0, 30);
    const name = String(req.body.owner_name || '').trim().slice(0, 80);
    if (phone && !normalizePhone(phone, orgSettings(req.org).defaultCountryCode)) {
      req.flash('danger', 'That WhatsApp number does not look right. Use digits, e.g. 604 555 0101 or +1 604 555 0101.');
      return res.redirect('/payroll#owner');
    }
    // Merge in the database (not from the cached org), so a concurrent settings change is never lost.
    await db('organizations').where({ id: req.org.id }).update({
      settings: db.raw(`jsonb_set(coalesce(settings, '{}'::jsonb), '{payroll}', coalesce(settings->'payroll', '{}'::jsonb) || ?::jsonb)`,
        [JSON.stringify({ ownerPhone: phone, ownerName: name })]),
    });
    clearOrgCache();
    await audit({ orgId: req.org.id, userId: req.user.id, action: 'payroll.settings', ip: req.ip, meta: { ownerPhoneSet: Boolean(phone) } });
    req.flash('success', 'Owner WhatsApp details saved.');
    const back = isDate(req.body.cycle) ? `/payroll?cycle=${req.body.cycle}#owner` : '/payroll#owner';
    res.redirect(back);
  },
};
