'use strict';
// Resolves the organization for every request, before any login or data access.
//   transworld.workdule.com          -> org "transworld"
//   transworld.localhost:3000         -> org "transworld" (dev; browsers resolve *.localhost)
//   localhost:3000/?org=transworld    -> org "transworld" (dev only, ALLOW_ORG_QUERY=true; remembered in a cookie)
//   workdule.com / localhost          -> no org: the organization finder and platform console
const env = require('../config/env');
const { organizations } = require('../models');
const { HttpError } = require('../utils/errors');

const RESERVED = new Set(['www', 'app', 'api', 'admin', 'platform', 'mail', 'static']);
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const DEV_COOKIE = 'wd_dev_org';

// Small in-memory cache so every request does not hit the organizations table.
const cache = new Map();
const TTL_MS = 30_000;
async function loadOrg(slug) {
  const hit = cache.get(slug);
  if (hit && hit.at > Date.now() - TTL_MS) return hit.org;
  const org = (await organizations.findBySlug(slug)) || null;
  cache.set(slug, { org, at: Date.now() });
  return org;
}
const clearOrgCache = () => cache.clear();

function slugFromHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  const base = env.APP_DOMAIN.toLowerCase();
  if (host === base || !host.endsWith(`.${base}`)) return null;
  const sub = host.slice(0, -(base.length + 1));
  if (sub.includes('.') || RESERVED.has(sub)) return null; // only one label: x.workdule.com
  return sub;
}

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

async function tenant(req, res, next) {
  let slug = slugFromHost(req.hostname);
  req.tenantSource = slug ? 'subdomain' : null;

  if (!slug && env.ALLOW_ORG_QUERY) {
    if (typeof req.query.org === 'string') {
      const q = req.query.org.trim().toLowerCase();
      if (q === '') {
        res.clearCookie(DEV_COOKIE);
        req.finderRequested = true; // "Switch" on a company login: show the finder even if someone is signed in
      } else if (SLUG.test(q)) {
        slug = q;
        res.cookie(DEV_COOKIE, q, { httpOnly: true, sameSite: 'lax' });
      }
    } else {
      const c = readCookie(req, DEV_COOKIE);
      if (c && SLUG.test(c)) slug = c;
    }
    if (slug) req.tenantSource = 'query';
  }

  req.org = null;
  if (slug) {
    const org = await loadOrg(slug);
    if (!org) {
      if (req.tenantSource === 'query') res.clearCookie(DEV_COOKIE);
      throw new HttpError(404, `No organization found at ${slug}.${env.APP_DOMAIN}`, { view: 'errors/org-not-found', slug });
    }
    if (org.status !== 'active') throw new HttpError(403, `${org.name} is suspended. Contact Workdule support.`);
    org.settings = org.settings || {};
    req.org = org;
  }
  res.locals.org = req.org;
  res.locals.tenantSource = req.tenantSource;
  next();
}

/** Absolute URL of an organization's login page (used by the finder). */
function orgUrl(req, slug, pathName = '/login') {
  const port = env.PUBLIC_PORT ?? (env.isProd ? '' : String(env.PORT));
  const portPart = port && port !== '80' && port !== '443' ? `:${port}` : '';
  return `${req.protocol}://${slug}.${env.APP_DOMAIN}${portPart}${pathName}`;
}

module.exports = { tenant, slugFromHost, orgUrl, clearOrgCache, DEV_COOKIE, SLUG };
