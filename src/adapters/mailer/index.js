'use strict';
// Mail adapters: every sender implements send({ to, subject, text }).
//   console  prints the message (development); keeps it in memory for tests
//   send({ to, subject, text, attachments? }) where attachments: [{ filename, content, contentType }]
//   smtp     any SMTP account (Microsoft 365, Google Workspace, Postmark, SES...) via SMTP_URL
const env = require('../../config/env');

const consoleMailer = {
  sent: [],
  async send(msg) {
    this.sent.push(msg);
    const files = (msg.attachments || []).map((a) => `[attached: ${a.filename}]`).join('\n');
    if (!env.isTest) console.log(`\n--- email to ${msg.to} ---\nSubject: ${msg.subject}\n\n${msg.text}${files ? `\n${files}` : ''}\n---------------\n`);
    return { id: `console-${this.sent.length}` };
  },
};

let transport = null;
const smtpMailer = {
  sent: [],
  async send(msg) {
    if (!transport) transport = require('nodemailer').createTransport(env.SMTP_URL);
    const info = await transport.sendMail({ from: env.MAIL_FROM, to: msg.to, subject: msg.subject, text: msg.text, attachments: msg.attachments || [] });
    return { id: info.messageId };
  },
};

module.exports = env.MAILER === 'smtp' ? smtpMailer : consoleMailer;
