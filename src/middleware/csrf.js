'use strict';
// Synchronizer-token CSRF protection. We have server-side sessions, so the token lives in the
// session and every non-GET request must send it back (hidden field "_csrf" or header "x-csrf-token").
// (Chosen over the csrf-csrf double-submit package in the plan: with sessions this is simpler and
// the pattern OWASP recommends first.)
const crypto = require('node:crypto');
const { HttpError } = require('../utils/errors');

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  res.locals.csrfToken = req.session.csrf;
  if (SAFE.has(req.method)) return next();
  const sent = String(req.body?._csrf || req.get('x-csrf-token') || '');
  const a = Buffer.from(sent);
  const b = Buffer.from(req.session.csrf);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError(403, 'Your form expired. Go back, reload the page and try again.');
  }
  next();
}

module.exports = csrf;
