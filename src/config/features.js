'use strict';
// Login switches. Set in .env; nothing is commented out, so every option stays tested.
//   TWO_STEP          off      never ask for an authenticator code (password only)
//                     optional users who set up an authenticator app are asked for it
//                     required owners/admins (org setting mfaRequiredRoles) and platform staff must set it up
//   EMAIL_LOGIN_CODE  true     after the password, users without an authenticator app get a 6-digit code by email
//   USER_INVITES      true     new users get an email link to set their own password (no admin-typed password)
// Tests can override them with features.set({...}) and features.reset().
const env = require('./env');

const fromEnv = () => ({ twoStep: env.TWO_STEP, emailLoginCode: env.EMAIL_LOGIN_CODE, userInvites: env.USER_INVITES });
let current = fromEnv();

module.exports = {
  get twoStep() { return current.twoStep; },
  get emailLoginCode() { return current.emailLoginCode; },
  get userInvites() { return current.userInvites; },
  set(over) { current = { ...current, ...over }; },
  reset() { current = fromEnv(); },
  /** Something an owner should see when the site is public. */
  weakLogin: () => env.isProd && current.twoStep !== 'required',
};
