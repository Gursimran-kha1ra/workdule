'use strict';
// Loads and validates environment settings once. Every other file reads config from here,
// never from process.env directly, so a missing or wrong value fails at start-up, not mid-request.
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });
const { z } = require('zod');

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  APP_DOMAIN: z.string().min(1).default('localhost'),
  PUBLIC_PORT: z.string().optional(),
  DATABASE_URL: z.string().min(1),
  OWNER_DATABASE_URL: z.string().min(1),
  TEST_DATABASE_URL: z.string().optional(),
  TEST_OWNER_DATABASE_URL: z.string().optional(),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  // 32 random bytes, base64. Encrypts two-step login secrets (and integration keys in Phase 2).
  // Changing it makes existing two-step setups unreadable: keep it in your password manager.
  ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32,
    'ENCRYPTION_KEY must be 32 random bytes in base64 (see .env.example)'),
  ALLOW_ORG_QUERY: bool,
  TRUST_PROXY: bool,
  MAILER: z.enum(['console', 'smtp']).default('console'),
  SMTP_URL: z.string().optional(), // smtps://user:pass@smtp.example.com:465
  MAIL_FROM: z.string().default('Workdule <no-reply@workdule.local>'),
  // Login switches (see src/config/features.js). Default: password only.
  TWO_STEP: z.enum(['off', 'optional', 'required']).default('off'),
  EMAIL_LOGIN_CODE: bool,
  USER_INVITES: bool,
  // Address lookup for site locations. 'nominatim' = OpenStreetMap (free, 1 request/second, needs a contact email).
  GEOCODER: z.enum(['off', 'nominatim']).default('nominatim'),
  GEOCODER_EMAIL: z.string().optional(),
  // Google Maps Platform (Phase 4). Used only for companies with the "google_maps" module switched on.
  //   GOOGLE_MAPS_SERVER_KEY   Places API (New) + Geocoding API, called from the server (never sent to browsers).
  //                            Restrict it in Google Cloud to those two APIs (and your server's IP if fixed).
  //   GOOGLE_MAPS_BROWSER_KEY  Maps JavaScript API only, for the satellite map on the site form. It is visible
  //                            in the page, so restrict it to your website addresses (*.workdule.ca/*) in Google Cloud.
  GOOGLE_MAPS_SERVER_KEY: z.string().optional(),
  GOOGLE_MAPS_BROWSER_KEY: z.string().optional(),
  // Phone push for time clock alerts. Only 'off' works for now (see src/adapters/push).
  PUSH_ALERTS: z.enum(['off', 'webpush']).default('off'),
  // Background check for missed clock-ins, every minute. Set to false to run it elsewhere.
  ALERTS_JOB: z.enum(['true', 'false', '1', '0', '']).optional().transform((v) => v !== 'false' && v !== '0'),
  SEED_PASSWORD: z.string().optional(),
  PLATFORM_OWNER_EMAIL: z.string().email().default('owner@workdule.local'),
});

function load() {
  const raw = { ...process.env };
  if (raw.NODE_ENV === 'test') {
    // Tests always run against the separate test database.
    raw.DATABASE_URL = raw.TEST_DATABASE_URL;
    raw.OWNER_DATABASE_URL = raw.TEST_OWNER_DATABASE_URL;
    raw.SESSION_SECRET = raw.SESSION_SECRET || 'test-secret-test-secret-test-secret-123';
    raw.ENCRYPTION_KEY = raw.ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64');
    // Tests run with the strictest login by default; individual tests switch features with features.set().
    raw.TWO_STEP = 'required'; raw.EMAIL_LOGIN_CODE = 'false'; raw.USER_INVITES = 'false';
    raw.MAILER = 'console'; raw.GEOCODER = 'off'; raw.GOOGLE_MAPS_SERVER_KEY = ''; raw.GOOGLE_MAPS_BROWSER_KEY = '';
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment settings (check your .env file):\n${msg}`);
  }
  const env = parsed.data;
  if (env.MAILER === 'smtp' && !env.SMTP_URL) throw new Error('MAILER=smtp needs SMTP_URL in .env');
  if ((env.EMAIL_LOGIN_CODE || env.USER_INVITES) && env.MAILER === 'console' && env.NODE_ENV === 'production') {
    throw new Error('EMAIL_LOGIN_CODE / USER_INVITES need a real mailer in production (MAILER=smtp).');
  }
  if (env.NODE_ENV === 'production' && env.ALLOW_ORG_QUERY) {
    throw new Error('ALLOW_ORG_QUERY must be off in production.');
  }
  return Object.freeze({
    ...env,
    isProd: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
  });
}

module.exports = load();
