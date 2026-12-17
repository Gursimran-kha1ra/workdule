'use strict';
// Phone push notifications. Adapters implement notify({ orgId, userIds, title, body, url }) -> number sent.
//   off      (default) sends nothing. Alerts still show on office screens (badge + on-screen alert).
//   webpush  NOT SWITCHED ON YET. Needs the live HTTPS site, VAPID keys, the "web-push" package,
//            a push_subscriptions table and a "Turn on phone alerts" button per user. On iPhone it only
//            works once Workdule is added to the Home Screen (iOS 16.4+). Build and test after go-live.
const env = require('../../config/env');

const off = { name: 'off', async notify() { return 0; } };

/*
const webpush = {
  name: 'webpush',
  async notify({ orgId, userIds, title, body, url }) {
    // const wp = require('web-push');
    // wp.setVapidDetails(`mailto:${env.MAIL_FROM}`, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    // for each subscription of userIds (push_subscriptions, inside withOrg(orgId)):
    //   await wp.sendNotification(sub, JSON.stringify({ title, body, url }));
    //   on 404/410 delete the subscription.
    return 0;
  },
};
*/

let adapter = off;
if (env.PUSH_ALERTS === 'webpush') {
  throw new Error('PUSH_ALERTS=webpush is not built yet (see src/adapters/push/index.js). Use PUSH_ALERTS=off.');
}

module.exports = {
  notify: (msg) => adapter.notify(msg),
  get name() { return adapter.name; },
  /** Tests swap in a fake. */
  use(a) { adapter = a; },
};
