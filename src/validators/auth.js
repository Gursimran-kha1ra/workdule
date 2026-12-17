'use strict';
const { z } = require('zod');

const login = z.object({
  email: z.string().trim().min(1, 'Enter your email').max(200),
  password: z.string().min(1, 'Enter your password').max(200),
  remember: z.string().optional(),
});
const find = z.object({ slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'Letters, numbers and dashes only') });
const forgot = z.object({ email: z.string().trim().email('Enter a valid email').max(200) });
const reset = z.object({
  password: z.string().min(12, 'Use at least 12 characters').max(200),
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });

/** zod error -> { field: message } for the form partials */
const fieldErrors = (err) => Object.fromEntries(err.issues.map((i) => [i.path[0], i.message]));

module.exports = { login, find, forgot, reset, fieldErrors };
