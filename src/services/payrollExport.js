'use strict';
// Hours file for the payroll software or the accountant. One export per click:
//   channel whatsapp  a wa.me link with the file's text filled in (WhatsApp cannot attach files).
//                     Long files are refused, because the link would not open reliably.
//   channel email     sends the file as an attachment through the company's SMTP mailer.
//                     With no SMTP set up, nothing is sent: the file is kept for download.
// Every export is logged in message_logs (kind hours_export) and audited, without recipient addresses.
const crypto = require('node:crypto');
const payroll = require('./payroll');
const { withOrg } = require('../db/tenant');
const { orgSettings } = require('../config/orgDefaults');
const { normalizePhone, waLink } = require('../adapters/messaging');
const { formatFor } = require('../adapters/payrollExport');
const { audit } = require('./audit');
const env = require('../config/env');
const mailer = require('../adapters/mailer');

// Conservative limit for a text in a wa.me link. This is a safety margin I chose, not a number
// checked against WhatsApp's documentation; adjust after testing with real phones.
const WA_TEXT_LIMIT = 3000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Validates a recipient for the channel. Returns the normalized value or null. */
function normalizeRecipient(channel, to, org) {
  if (channel === 'email') {
    const v = String(to || '').trim().toLowerCase();
    return EMAIL_RE.test(v) ? v : null;
  }
  return normalizePhone(to, orgSettings(org).defaultCountryCode);
}

/**
 * Creates one hours export and sends or keeps it.
 * Returns { status, link, filename, batch, row, format, count }.
 * status: ready (WhatsApp link made), sent (email delivered), not_configured (no SMTP), too_long (WhatsApp).
 */
async function createExport({ org, user, ip, date, format, channel, to }) {
  const report = await payroll.cycleReport({ org, date });
  const s = orgSettings(org);
  const key = format || s.payroll.exportFormat || 'csv';
  const f = formatFor(key);
  const pay = payroll.isFull(org);
  const content = f.build(report, { pay });
  const filename = `hours-${org.slug}-${report.cycle.start}-to-${report.cycle.end}.${f.ext}`;
  const count = report.guards.reduce((n, g) => n + g.shifts.filter((x) => x.hours > 0 && !x.cancelled).length, 0);
  const subject = `${org.name} hours ${report.cycle.start} to ${report.cycle.end}`;
  const recipient = normalizeRecipient(channel, to, org);

  let status = 'ready';
  let link = null;
  let providerId = null;
  if (!recipient) {
    status = 'no_recipient';
  } else if (channel === 'whatsapp') {
    if (content.length > WA_TEXT_LIMIT) status = 'too_long';
    else link = waLink(recipient, content);
  } else if (env.MAILER === 'smtp') {
    const sent = await mailer.send({
      to: recipient, subject,
      text: `Attached: the hours file for ${org.name}, ${report.cycle.start} to ${report.cycle.end}.`,
      attachments: [{ filename, content, contentType: `${f.mime}; charset=utf-8` }],
    });
    status = 'sent';
    providerId = sent.id;
  } else {
    status = 'not_configured';
  }

  const batch = crypto.randomUUID();
  const channelName = channel === 'email' ? 'email' : 'walink';
  const row = await withOrg(org.id, async (t) => {
    const [r] = await t('message_logs').insert({
      org_id: org.id, guard_id: null, kind: 'hours_export', channel: channelName,
      to: recipient, body: content, status, link, provider_id: providerId,
      response: { format: key, filename, cycle: report.cycle, count },
      created_by: user.id, publish_batch: batch,
    }).returning('*');
    return r;
  });
  await audit({ orgId: org.id, userId: user.id, action: 'payroll.export', entity: 'pay_cycle', entityId: report.cycle.start, ip,
    meta: { format: key, channel: channelName, status, cycle: report.cycle, rows: count } });
  return { status, link, filename, batch, row, format: key, count };
}

module.exports = { createExport, normalizeRecipient, WA_TEXT_LIMIT };
