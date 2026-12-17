'use strict';
// Express setup. Middleware order matters and is commented step by step.
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const layouts = require('express-ejs-layouts');
const env = require('./config/env');
const { tenant } = require('./middleware/tenant');
const { loadUser, requireMfaSetup } = require('./middleware/auth');
const csrf = require('./middleware/csrf');
const locals = require('./middleware/locals');
const { notFoundHandler, errorHandler } = require('./middleware/errors');
const routes = require('./routes');

const root = path.join(__dirname, '..');
const nm = (p) => path.join(root, 'node_modules', p);

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', 1);

  // 1. Views: EJS with layouts. Includes like include('partials/ui/field') resolve from src/views.
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.use(layouts);
  app.set('layout', 'layouts/app');

  // 2. Security headers. No inline scripts; style attributes allowed for per-chip/brand colours only.
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        styleSrcAttr: ["'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https://tile.openstreetmap.org'], // map tiles on the site form
        fontSrc: ["'self'"],
        formAction: ["'self'", `*.${env.APP_DOMAIN}:*`, `*.${env.APP_DOMAIN}`],
        upgradeInsecureRequests: env.isProd ? [] : null,
      },
    },
    hsts: env.isProd,
  }));

  // 3. Static files before sessions (no session lookups for CSS/JS). Bootstrap from node_modules.
  const staticOpts = { maxAge: env.isProd ? '7d' : 0, index: false };
  app.use('/vendor/bootstrap', express.static(nm('bootstrap/dist'), staticOpts));
  app.use('/vendor/bootstrap-icons', express.static(nm('bootstrap-icons/font'), staticOpts));
  app.use('/vendor/leaflet', express.static(nm('leaflet/dist'), staticOpts));
  app.use(express.static(path.join(root, 'public'), staticOpts));
  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // 4. Body parsing (forms + small JSON).
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(express.json({ limit: '200kb' }));

  // 5. Organization from the address. Must run before sessions are trusted.
  app.use(tenant);

  // 6. Sessions in Postgres. Host-only cookie: transworld.workdule.com and other.workdule.com
  //    never share it. The session also records its orgId, checked in loadUser.
  app.use(session({
    name: 'wd.sid',
    store: new PgSession({ conString: env.DATABASE_URL, tableName: 'session', createTableIfMissing: false, pruneSessionInterval: env.isTest ? false : 15 * 60 }),
    secret: env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: env.isProd, maxAge: 8 * 3600 * 1000 },
  }));

  // 7. User, CSRF, view helpers (menu built from can()).
  app.use(loadUser);
  app.use(csrf);
  app.use(locals);
  app.use(requireMfaSetup);

  // 8. Routes, then 404 and errors.
  app.use(routes);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
