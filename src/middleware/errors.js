'use strict';
const env = require('../config/env');

function notFoundHandler(req, res) {
  res.status(404).render('errors/error', { layout: req.user ? 'layouts/app' : 'layouts/auth', status: 404, message: 'Page not found.', title: 'Not found' });
}

function errorHandler(err, req, res, next) {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  if (res.headersSent) return;
  const message = status >= 500 && env.isProd ? 'Something went wrong. Please try again.' : err.message;
  if (req.accepts(['html', 'json']) === 'json' && !req.accepts('html')) {
    return res.status(status).json({ error: message });
  }
  res.status(status).render(err.view || 'errors/error', {
    layout: req.user && res.locals.menu?.length ? 'layouts/app' : 'layouts/auth',
    status, message, slug: err.slug, title: `Error ${status}`, rootUrl: res.locals.rootUrl || `${req.protocol}://${env.APP_DOMAIN}${env.isProd ? '' : `:${env.PORT}`}/`,
    stack: !env.isProd && status >= 500 ? err.stack : null,
  });
}

module.exports = { notFoundHandler, errorHandler };
