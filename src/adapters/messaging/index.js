'use strict';
// Messaging adapters. Every channel implements send({ to, body }) -> { status, link?, providerId?, response? }.
//   walink    builds a wa.me link with the text filled in; the officer taps it to send from the
//             company phone. Status 'ready' until the officer marks it sent. Works with no setup.
//   whatsapp  (Phase 2) WhatsApp Cloud API through the org's own Business number and approved template.
// The org picks its channel in settings.messaging.channel.
const { orgSettings } = require('../../config/orgDefaults');

/** "604 555 0101" -> "16045550101" using the org's default country code. Null if not a usable number. */
function normalizePhone(phone, defaultCc = '1') {
  if (!phone) return null;
  const raw = String(phone).trim();
  let digits = raw.replace(/\D/g, '');
  if (!raw.startsWith('+') && digits.length === 10) digits = defaultCc + digits;
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

const waLink = (digits, text) => `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;

const ADAPTERS = {
  walink: {
    channel: 'walink',
    async send({ to, body }) {
      return to ? { status: 'ready', link: waLink(to, body) } : { status: 'no_phone', link: null };
    },
  },
};

function adapterFor(org) {
  const name = orgSettings(org).messaging.channel;
  const a = ADAPTERS[name];
  if (!a) throw new Error(`Messaging channel "${name}" is not available yet`);
  return a;
}

module.exports = { adapterFor, normalizePhone, waLink, ADAPTERS };
