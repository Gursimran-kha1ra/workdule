'use strict';
// Publishing a date range:
//  1. drafts -> published, with pay and bill rates frozen (rate rule in rates.js)
//  2. published shifts changed since the last publish get their rates re-frozen
//  3. every affected guard gets ONE message: new/changed shifts, and shifts taken off them
//  4. the changes are marked announced; everything is logged
// Supervisors publish only their own sites.
const crypto = require('node:crypto');
const { withOrg } = require('../db/tenant');
const { can } = require('../policy');
const { addDays } = require('../utils/time');
const { orgSettings } = require('../config/orgDefaults');
const { adapterFor, normalizePhone } = require('../adapters/messaging');
const { effectiveRate, guardRateOn } = require('./rates');
const { scheduledHours } = require('./hours');
const { audit } = require('./audit');
const fmt = require('../utils/format');

const hhmm = (t) => String(t).slice(0, 5);
const nextDay = (s) => (hhmm(s.end_time) <= hhmm(s.start_time) ? ' (next day)' : '');
const line = (s) => `${fmt.dowDdMon(s.date)} | ${s.site_name} | ${s.position_name} | ${hhmm(s.start_time)} - ${hhmm(s.end_time)}${nextDay(s)}`;

/** What publishing this range would do, without doing it. */
async function preview({ org, user, from, to }) {
  return withOrg(org.id, (t) => gather(t, org, user, from, to));
}

async function gather(t, org, user, from, to) {
  const drafts = (await t('shifts').where({ org_id: org.id, status: 'draft' }).whereBetween('date', [from, to]))
    .filter((s) => can(user, 'shifts.publish', s));
  const events = await t('shift_events').where({ org_id: org.id, announce: true }).whereNull('announced_at')
    .whereBetween('shift_date', [from, to]);
  // Supervisors only announce changes at their own sites (site from the event's before/after).
  const allowedEvents = events.filter((e) => {
    const sites = [e.before?.site_id, e.after?.site_id].filter(Boolean);
    return sites.every((site_id) => can(user, 'shifts.publish', { site_id }));
  });
  const guardIds = new Set(drafts.map((s) => s.guard_id).filter(Boolean));
  for (const e of allowedEvents) for (const g of e.affected_guard_ids || []) guardIds.add(g);
  return { drafts, events: allowedEvents, guardIds: [...guardIds] };
}

async function publish({ org, user, from, to, baseUrl = null }) {
  const batch = crypto.randomUUID();
  const settings = orgSettings(org);
  const adapter = adapterFor(org);

  const result = await withOrg(org.id, async (t) => {
    const { drafts, events, guardIds } = await gather(t, org, user, from, to);
    const changedIds = new Set(events.map((e) => e.shift_id));
    const toFreeze = new Set([...drafts.map((s) => s.id), ...changedIds]);

    // Freeze rates on everything being published or re-announced.
    const shifts = toFreeze.size ? await t('shifts').where({ org_id: org.id }).whereIn('id', [...toFreeze]).whereNot('status', 'cancelled') : [];
    const sites = new Map((await t('sites').where({ org_id: org.id })).map((s) => [s.id, s]));
    const rateRows = await t('guard_pay_rates').where({ org_id: org.id });
    for (const s of shifts) {
      const site = sites.get(s.site_id);
      const history = rateRows.filter((r) => r.guard_id === s.guard_id);
      const { rate } = effectiveRate({ override: s.rate_override, siteRate: site?.pay_rate, guardRate: s.guard_id ? guardRateOn(history, s.date) : null });
      await t('shifts').where({ org_id: org.id, id: s.id }).update({
        status: 'published', published_at: s.status === 'draft' ? t.fn.now() : s.published_at,
        pay_rate_snapshot: rate, bill_rate_snapshot: site?.bill_rate ?? null, updated_at: t.fn.now(),
      });
    }
    for (const s of drafts) {
      await t('shift_events').insert({ org_id: org.id, shift_id: s.id, user_id: user.id, action: 'published', shift_date: s.date,
        affected_guard_ids: s.guard_id ? [s.guard_id] : [], announce: false, announced_at: t.fn.now() });
    }

    // One message per affected guard.
    const affectedShiftIds = [...new Set([...drafts.map((s) => s.id), ...changedIds])];
    const current = affectedShiftIds.length
      ? await t('shifts').where('shifts.org_id', org.id).whereIn('shifts.id', affectedShiftIds)
        .join('sites', 'sites.id', 'shifts.site_id').join('positions', 'positions.id', 'shifts.position_id')
        .select('shifts.*', 'sites.name as site_name', 'positions.name as position_name')
      : [];
    const byId = new Map(current.map((s) => [s.id, s]));
    const guards = guardIds.length ? await t('guards').where({ org_id: org.id }).whereIn('id', guardIds) : [];
    const messages = [];
    for (const g of guards) {
      const mine = current.filter((s) => s.guard_id === g.id && s.status === 'published')
        .sort((a, b) => a.date.localeCompare(b.date) || hhmm(a.start_time).localeCompare(hhmm(b.start_time)));
      // Taken off: an event listed this guard, but the shift is now cancelled, deleted or someone else's.
      const removed = [];
      const seen = new Set();
      for (const e of events) {
        if (!(e.affected_guard_ids || []).includes(g.id) || seen.has(e.shift_id)) continue;
        const now = byId.get(e.shift_id);
        const stillMine = now && now.guard_id === g.id && now.status === 'published';
        if (!stillMine && e.before?.guard_id === g.id) {
          seen.add(e.shift_id);
          const b = e.before;
          const site = sites.get(b.site_id);
          removed.push(`${fmt.dowDdMon(b.date)} | ${site?.name || 'Site'} | ${hhmm(b.start_time)} - ${hhmm(b.end_time)}${nextDay(b)}`);
        }
      }
      if (!mine.length && !removed.length) continue;
      const tpl = settings.scheduleMessage;
      const body = [
        tpl.header.replace('{org}', org.name).replace('{name}', g.name), '',
        ...(mine.length ? [tpl.changedTitle, ...mine.map(line), ''] : []),
        ...(removed.length ? [tpl.removedTitle, ...removed, ''] : []),
        tpl.footer,
        ...(baseUrl ? [`See and confirm your shifts: ${baseUrl}/me`] : []),
      ].join('\n');
      const to = normalizePhone(g.phone, settings.defaultCountryCode);
      const sent = await adapter.send({ to, body });
      const [log] = await t('message_logs').insert({
        org_id: org.id, guard_id: g.id, kind: 'schedule_update', channel: adapter.channel, to, body,
        status: sent.status, link: sent.link ?? null, provider_id: sent.providerId ?? null,
        response: sent.response ? JSON.stringify(sent.response) : null, created_by: user.id, publish_batch: batch,
      }).returning('*');
      messages.push({ ...log, guard_name: g.name, shifts: mine.length, removed: removed.length });
    }
    if (events.length) await t('shift_events').whereIn('id', events.map((e) => e.id)).update({ announced_at: t.fn.now() });

    return {
      batch, published: drafts.length, changed: changedIds.size, messages,
      hours: drafts.reduce((a, s) => a + scheduledHours(s, org.timezone), 0),
    };
  });
  await audit({ orgId: org.id, userId: user.id, action: 'schedule.publish', entity: 'shifts',
    meta: { from, to, published: result.published, changed: result.changed, messages: result.messages.length, batch } });
  return result;
}

/** Range helper for "publish this week" */
const weekRange = (start) => ({ from: start, to: addDays(start, 6) });

module.exports = { preview, publish, weekRange };
