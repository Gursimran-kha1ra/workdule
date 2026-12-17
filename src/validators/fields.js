'use strict';
// Reusable zod field types for HTML forms (empty inputs arrive as "").
const { z } = require('zod');

const emptyToNull = (v) => (v === '' || v === undefined ? null : v);

const f = {
  text: (max = 200) => z.string().trim().min(1, 'Required').max(max),
  optText: (max = 2000) => z.preprocess((v) => emptyToNull(typeof v === 'string' ? v.trim() : v), z.string().max(max).nullable()),
  email: () => z.string().trim().toLowerCase().email('Enter a valid email').max(200),
  optEmail: () => z.preprocess((v) => emptyToNull(typeof v === 'string' ? v.trim() : v), z.string().email('Enter a valid email').max(200).nullable()),
  phone: () => z.preprocess(emptyToNull, z.string().trim().regex(/^[+\d][\d\s().-]{6,24}$/, 'Enter a valid phone number').nullable()),
  money: () => z.preprocess(emptyToNull, z.coerce.number({ message: 'Enter an amount' }).min(0, 'Cannot be negative').max(9999).nullable()),
  coord: (min, max) => z.preprocess(emptyToNull, z.coerce.number({ message: 'Enter a number' }).min(min).max(max).nullable()),
  int: (min = 0, max = 100000, fallback = 100) => z.preprocess((v) => (v === '' || v == null ? fallback : v), z.coerce.number({ message: 'Enter a whole number' }).int('Enter a whole number').min(min).max(max)),
  ref: () => z.string().uuid('Choose an option'),
  optRef: () => z.preprocess(emptyToNull, z.string().uuid('Choose an option').nullable()),
  date: () => z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable()),
  color: () => z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #2563eb'),
  bool: () => z.preprocess((v) => v === 'on' || v === 'true' || v === true || v === '1', z.boolean()),
  oneOf: (values) => z.enum(values, { message: 'Choose an option' }),
  refs: () => z.preprocess((v) => (v == null || v === '' ? [] : [].concat(v)), z.array(z.string().uuid()).max(500)),
  password: () => z.string().min(12, 'Use at least 12 characters').max(200),
};

module.exports = f;
