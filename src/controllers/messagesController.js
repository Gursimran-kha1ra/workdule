'use strict';
// Message log: every guard message, with the wa.me link to send it and a "mark sent" button.
const m = require('../models');
const payroll = require('../services/payroll');
const { authorize, can } = require('../policy');

// Pay summaries contain pay estimates: only people who may see rates see them.
// Pay amounts: hidden from people without rates.view (summaries always; hours files when the company runs the full module).
const hiddenKinds = (user, org) => (can(user, 'rates.view') ? [] : ['pay_summary', ...(payroll.isFull(org) ? ['hours_export'] : [])]);
const { isUuid } = require('../db/tenant');
const { notFound } = require('../utils/errors');

module.exports = {
  async list(req, res) {
    authorize(req.user, 'messages.view');
    const batch = isUuid(req.query.batch) ? req.query.batch : null;
    const rows = await m.messageLogs.forOrg(req.org.id).recent({ batch, excludeKinds: hiddenKinds(req.user, req.org) });
    res.render('pages/messages/index', { title: 'Messages', rows, batch, pageScripts: ['/js/features/messages.js', '/js/features/copy.js'] });
  },

  async markSent(req, res) {
    authorize(req.user, 'messages.view');
    if (!isUuid(req.params.id)) throw notFound('Message');
    const repo = m.messageLogs.forOrg(req.org.id);
    const row = await repo.find(req.params.id);
    if (!row || hiddenKinds(req.user, req.org).includes(row.kind)) throw notFound('Message');
    if (row.status === 'ready') await repo.update(row.id, { status: 'sent' });
    if (req.get('x-requested-with') === 'fetch') return res.json({ ok: true });
    res.redirect(['pay_summary', 'hours_summary', 'hours', 'hours_export'].includes(row.kind) ? '/payroll' : row.publish_batch ? `/messages?batch=${row.publish_batch}` : '/messages');
  },
};
