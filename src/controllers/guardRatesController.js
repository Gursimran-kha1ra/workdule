'use strict';
// A guard's pay-rate history. Past shifts keep the rate in force on their date.
const { z } = require('zod');
const m = require('../models');
const { authorize, can } = require('../policy');
const { isUuid } = require('../db/tenant');
const { notFound } = require('../utils/errors');
const { audit } = require('../services/audit');

const schema = z.object({
  rate: z.coerce.number({ message: 'Enter a rate' }).min(0, 'Cannot be negative').max(999),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
});

async function loadGuard(req) {
  if (!isUuid(req.params.id)) throw notFound('Guard');
  const g = await m.guards.forOrg(req.org.id).find(req.params.id);
  if (!g) throw notFound('Guard');
  return g;
}

async function render(req, res, guard, { values = {}, errors = {}, status = 200 } = {}) {
  const rates = (await m.guardPayRates.forOrg(req.org.id).all({ guard_id: guard.id })).sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  res.status(status).render('pages/guards/rates', { title: `Pay rates: ${guard.name}`, guard, rates, values, errors, canEdit: can(req.user, 'rates.edit') });
}

module.exports = {
  async list(req, res) {
    authorize(req.user, 'rates.view');
    await render(req, res, await loadGuard(req));
  },
  async add(req, res) {
    authorize(req.user, 'rates.edit');
    const guard = await loadGuard(req);
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return render(req, res, guard, { values: req.body, errors: Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])), status: 422 });
    try {
      await m.guardPayRates.forOrg(req.org.id).create({ guard_id: guard.id, ...parsed.data });
    } catch (e) {
      if (e.code === '23505') return render(req, res, guard, { values: req.body, errors: { effective_from: 'There is already a rate from this date.' }, status: 422 });
      throw e;
    }
    await audit({ orgId: req.org.id, userId: req.user.id, action: 'guard_rate.create', entity: 'guards', entityId: guard.id, meta: parsed.data });
    req.flash('success', 'Pay rate added.');
    res.redirect(`/guards/${guard.id}/rates`);
  },
  async remove(req, res) {
    authorize(req.user, 'rates.edit');
    const guard = await loadGuard(req);
    if (!isUuid(req.params.rateId)) throw notFound('Rate');
    const repo = m.guardPayRates.forOrg(req.org.id);
    const rate = await repo.find(req.params.rateId);
    if (!rate || rate.guard_id !== guard.id) throw notFound('Rate');
    await repo.remove(rate.id);
    await audit({ orgId: req.org.id, userId: req.user.id, action: 'guard_rate.delete', entity: 'guards', entityId: guard.id, meta: { rate: rate.rate, effective_from: rate.effective_from } });
    req.flash('success', 'Pay rate removed. Shifts already published keep their frozen rate.');
    res.redirect(`/guards/${guard.id}/rates`);
  },};
