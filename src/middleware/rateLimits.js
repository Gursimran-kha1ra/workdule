'use strict';
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const env = require('../config/env');

// Per IP. The per-account lockout in authService covers slow guessing from many IPs.
// Memory store is fine for one server; switch to a Postgres/Redis store before running several.
const handler = (req, res) => res.status(429).render('errors/error', {
  layout: 'layouts/auth', status: 429, title: 'Too many attempts',
  message: 'Too many attempts. Wait 15 minutes and try again.',
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: env.isTest ? 1000 : 20, standardHeaders: 'draft-8', legacyHeaders: false, handler,
});
const resetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: env.isTest ? 1000 : 5, standardHeaders: 'draft-8', legacyHeaders: false, handler,
});

// Google address suggestions cost money per request: about 2 per second per person is plenty while typing.
const placesLimiter = rateLimit({
  windowMs: 60 * 1000, limit: env.isTest ? 1000 : 120, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  handler: (req, res) => res.status(429).json({ error: 'Too many address lookups. Wait a minute.' }),
});

module.exports = { loginLimiter, resetLimiter, placesLimiter };
