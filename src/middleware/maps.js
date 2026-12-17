'use strict';
// Site form only: switches on Google address suggestions and the Google satellite map for companies
// with the google_maps module (and the keys configured). Everywhere else the strict default CSP stays.
//
// The Maps JavaScript API needs a looser Content-Security-Policy (Google's own list, see
// https://developers.google.com/maps/documentation/javascript/content-security-policy), so this page
// gets a nonce-based policy: only scripts carrying this request's nonce (ours) may run, plus what
// they load ('strict-dynamic'). 'unsafe-eval' and inline styles are required by Google's map code.
const crypto = require('node:crypto');
const env = require('../config/env');
const geocoder = require('../adapters/geocoder');

function siteFormMaps(req, res, next) {
  const key = geocoder.mapKeyFor(req.org);
  res.locals.maps = { suggest: geocoder.googleFor(req.org), satelliteKey: key };
  if (key) {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.locals.nonceAttr = ` nonce="${nonce}"`;
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      `script-src 'nonce-${nonce}' 'strict-dynamic' 'unsafe-eval' https: blob:`,
      "img-src 'self' data: https://*.googleapis.com https://*.gstatic.com *.google.com *.googleusercontent.com https://tile.openstreetmap.org",
      "connect-src 'self' https://*.googleapis.com *.google.com https://*.gstatic.com data: blob:",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "frame-src *.google.com",
      "worker-src 'self' blob:", // our service worker (sw.js) + Google's map workers
      "object-src 'none'",
      "base-uri 'self'",
      `form-action 'self' *.${env.APP_DOMAIN}:* *.${env.APP_DOMAIN}`,
      "frame-ancestors 'self'",
      "script-src-attr 'none'",
      ...(env.isProd ? ['upgrade-insecure-requests'] : []),
    ].join('; '));
  }
  next();
}

module.exports = { siteFormMaps };
