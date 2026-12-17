'use strict';
// View helpers available in every template.
const { can, menuFor } = require('../policy');
const fmt = require('../utils/format');
const { roleLabel } = require('../config/roles');
const env = require('../config/env');

const rootUrl = (req) => {
  const port = env.PUBLIC_PORT ?? (env.isProd ? '' : String(env.PORT));
  return `${req.protocol}://${env.APP_DOMAIN}${port && port !== '80' && port !== '443' ? `:${port}` : ''}/`;
};

function locals(req, res, next) {
  const user = req.user;
  res.locals.can = (perm, record) => can(user, perm, record);
  res.locals.menu = user ? menuFor(user) : [];
  res.locals.currentPath = req.path;
  res.locals.fmt = fmt;
  res.locals.roleLabel = (k) => user?.orgRoles?.[k]?.label ?? roleLabel(k);
  res.locals.appDomain = env.APP_DOMAIN;
  res.locals.rootUrl = rootUrl(req);
  res.locals.isDev = !env.isProd;
  res.locals.pageScripts = [];
  // Owners see a warning when the site is public and login is password-only.
  res.locals.weakLogin = require('../config/features').weakLogin() && can(user, 'settings.manage');
  res.locals.title = 'Workdule';
  // flash: one-time messages shown as toasts on the next page
  res.locals.flash = req.session?.flash || [];
  if (req.session) delete req.session.flash;
  req.flash = (type, message) => {
    req.session.flash = [...(req.session.flash || []), { type, message }];
  };
  next();
}

module.exports = locals;
