'use strict';
// Payroll hours for one pay cycle.
// Two modules per organization (orgDefaults.payroll.module):
//   hours (default)  hours per guard, sent as WhatsApp text. No pay amounts, no overtime.
//   full             adds overtime and an ESTIMATE of gross pay. No tax, CPP or EI (HANDOVER.md).
// The calculations always run (they are cheap); the module decides what is shown and sent.
//  - Shifts belong to the cycle of the date they start (payCycles.cycleFor).
//  - Pay hours: approved actual times win; otherwise scheduled times (hours.payHours).
//    Shifts not yet approved are counted at scheduled times and flagged.
//  - Drafts never count. Cancelled shifts and no-shows pay 0 h.
//  - Rate: frozen on the shift at publishing; else the live rule (override, else higher of site
//    and guard rate). No rate = no pay estimate for that shift (flagged), hours still count.
//  - Overtime: overtime.allocate with the org's rules (default BC).
const crypto = require('node:crypto');
const { withOrg } = require('../db/tenant');
const { cycleFor } = require('./payCycles');
const { payHours, workedInterval, scheduledInterval } = require('./hours');
const { allocate, weekStart } = require('./overtime');
const { guardRateOn, effectiveRate } = require('./rates');
const { orgSettings } = require('../config/orgDefaults');
const { addDays, epochToLocal, todayIn } = require('../utils/time');
const fmt = require('../utils/format');
const { adapterFor, normalizePhone } = require('../adapters/messaging');
const { audit } = require('./audit');

const round2 = (n) => Math.round(n * 100) / 100;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
/** True when the organization uses the full payroll module (pay and overtime estimates). */
const isFull = (org) => orgSettings(org).payroll.module === 'full';

/** The cycle containing `date` (default: the cycle before the current one, i.e. the one to pay). */
function resolveCycle(org, date) {
  if (isDate(date)) return cycleFor(date, org.pay_cycle);
  const current = cycleFor(todayIn(org.timezone), org.pay_cycle);
  return cycleFor(addDays(current.start, -1), org.pay_cycle);
}

/** Hours, overtime and pay estimate per guard for the cycle containing `date`. */
async function cycleReport({ org, date, now = Date.now() }) {
  const cycle = resolveCycle(org, date);
  const s = orgSettings(org);
  const otRules = s.overtime;
  // Load from the start of the overtime week containing the cycle start: weekly overtime needs those days.
  const from = weekStart(cycle.start, otRules.weekStartsOn);
  return withOrg(org.id, async (t) => {
    const rows = await t('shifts').where('shifts.org_id', org.id).whereBetween('shifts.date', [from, cycle.end])
      .whereNotNull('shifts.guard_id').whereIn('shifts.status', ['published', 'cancelled'])
      .join('sites', 'sites.id', 'shifts.site_id').join('guards', 'guards.id', 'shifts.guard_id')
      .join('positions', 'positions.id', 'shifts.position_id')
      .leftJoin('time_entries', 'time_entries.shift_id', 'shifts.id')
      .select('shifts.*', 'sites.name as site_name', 'sites.pay_rate as site_pay_rate', 'guards.name as guard_name',
        'guards.phone as guard_phone', 'guards.status as guard_status', 'positions.name as position_name',
        'time_entries.clock_in', 'time_entries.clock_out', 'time_entries.no_show', 'time_entries.approved_at',
        'time_entries.status as entry_status')
      .orderBy([{ column: 'shifts.date' }, { column: 'shifts.start_time' }]);
    const guardIds = [...new Set(rows.map((r) => r.guard_id))];
    const rateRows = guardIds.length ? await t('guard_pay_rates').where({ org_id: org.id }).whereIn('guard_id', guardIds) : [];
    const ratesBy = new Map();
    for (const r of rateRows) ratesBy.set(r.guard_id, [...(ratesBy.get(r.guard_id) || []), r]);

    const byGuard = new Map();
    for (const r of rows) {
      const hours = r.status === 'cancelled' ? 0 : payHours(r, org.timezone);
      const iv = workedInterval(r, org.timezone);
      const sched = scheduledInterval(r, org.timezone);
      const rate = r.pay_rate_snapshot != null ? Number(r.pay_rate_snapshot)
        : effectiveRate({ override: r.rate_override, siteRate: r.site_pay_rate, guardRate: guardRateOn(ratesBy.get(r.guard_id), r.date) }).rate;
      const item = {
        id: r.id, date: r.date, start: iv.start, hours, rate,
        site: r.site_name, position: r.position_name,
        from: epochToLocal(iv.start, org.timezone).time, to: epochToLocal(iv.end, org.timezone).time,
        approved: r.entry_status === 'approved' || Boolean(r.approved_at),
        ended: now >= sched.end, noShow: Boolean(r.no_show), cancelled: r.status === 'cancelled',
        inCycle: r.date >= cycle.start && r.date <= cycle.end,
      };
      if (!byGuard.has(r.guard_id)) byGuard.set(r.guard_id, { id: r.guard_id, name: r.guard_name, phone: r.guard_phone, status: r.guard_status, items: [] });
      byGuard.get(r.guard_id).items.push(item);
    }

    const guards = [];
    for (const g of byGuard.values()) {
      const split = allocate(g.items.map((i) => ({ key: i.id, date: i.date, start: i.start, hours: i.hours })), otRules);
      const shifts = g.items.filter((i) => i.inCycle).map((i) => {
        const c = split.get(i.id);
        const pay = i.rate == null ? null : i.rate * (c.regular + 1.5 * c.ot15 + 2 * c.ot2);
        return { ...i, ...c, pay };
      });
      if (!shifts.length) continue;
      const sum = (k) => shifts.reduce((a, x) => a + (x[k] || 0), 0);
      const missingRate = shifts.filter((x) => x.rate == null && x.hours > 0).length;
      guards.push({
        id: g.id, name: g.name, phone: g.phone, status: g.status, shifts,
        hours: sum('hours'), regular: sum('regular'), ot15: sum('ot15'), ot2: sum('ot2'),
        pay: missingRate ? null : sum('pay'), payPartial: sum('pay'), missingRate,
        notApproved: shifts.filter((x) => !x.approved && !x.cancelled && x.hours > 0).length,
        notEnded: shifts.filter((x) => !x.ended && !x.cancelled).length,
      });
    }
    guards.sort((a, b) => a.name.localeCompare(b.name));
    const total = (k) => guards.reduce((a, x) => a + (x[k] || 0), 0);
    return {
      cycle, guards, otRules,
      totals: { hours: total('hours'), regular: total('regular'), ot15: total('ot15'), ot2: total('ot2'),
        pay: guards.some((g) => g.pay == null) ? null : total('pay'), payPartial: total('payPartial'),
        notApproved: total('notApproved'), notEnded: total('notEnded'), missingRate: total('missingRate'), guards: guards.length },
    };
  });
}

// ------------------------------------------------------------------ messages

const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
/** 13.75 -> "13.75", 13 -> "13", 109.0833 -> "109.08" */
const h2 = (h) => String(round2(h));
const cycleLabel = (c) => ({ start: fmt.dayMonth(c.start), end: `${fmt.dayMonth(c.end)} ${c.end.slice(0, 4)}` });

/** Guard hours text, in the handover format. */
function guardMessage(org, report, g) {
  const s = orgSettings(org).hoursMessage;
  const lab = cycleLabel(report.cycle);
  const lines = g.shifts.filter((x) => x.hours > 0)
    .map((x) => `${fmt.dowDdMon(x.date)} | ${x.site} | ${x.from} - ${x.to} | ${h2(x.hours)} h`);
  return [
    fill(s.header, { start: lab.start, end: lab.end, name: g.name, org: org.name }),
    '',
    ...lines,
    '',
    `Total hours: ${h2(g.hours)} (${fmt.hoursMinutes(g.hours)})`,
    '',
    fill(s.footer, { org: org.name, name: g.name }),
  ].join('\n');
}

const money = (n) => `$${Number(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Hours-only summary for the owner (module "hours"): each guard's hours, no pay amounts. */
function ownerHoursMessage(org, report) {
  const lab = cycleLabel(report.cycle);
  const t = report.totals;
  const out = [
    `${org.name} - hours for pay cycle ${lab.start} to ${lab.end}`,
    '',
    ...report.guards.filter((g) => g.hours > 0).map((g) => {
      const n = g.shifts.filter((x) => x.hours > 0).length;
      return `${g.name}: ${h2(g.hours)} h (${n} shift${n === 1 ? '' : 's'})${g.notApproved ? ` | ${g.notApproved} not approved` : ''}`;
    }),
    '',
    `Guards: ${t.guards} | Total hours: ${h2(t.hours)} (${fmt.hoursMinutes(t.hours)})`,
  ];
  if (t.notApproved) out.push(`Not yet approved: ${t.notApproved} shift${t.notApproved === 1 ? '' : 's'} (counted at scheduled times).`);
  if (t.notEnded) out.push(`Still to be worked: ${t.notEnded} shift${t.notEnded === 1 ? '' : 's'} (counted at scheduled times).`);
  return out.join('\n');
}

/** Owner summary: hours only, or (module "full") hours, overtime and estimated gross pay per guard. */
function ownerMessage(org, report, { full = isFull(org) } = {}) {
  if (!full) return ownerHoursMessage(org, report);
  const lab = cycleLabel(report.cycle);
  const t = report.totals;
  const lines = report.guards.filter((g) => g.hours > 0).map((g) => {
    const parts = [`${g.name}: ${h2(g.hours)} h`];
    const ot = [];
    if (g.ot15 > 0.004) ot.push(`${h2(g.ot15)} h x1.5`);
    if (g.ot2 > 0.004) ot.push(`${h2(g.ot2)} h x2`);
    if (ot.length) parts.push(`OT ${ot.join(', ')}`);
    parts.push(g.pay == null ? (g.payPartial ? `est. ${money(g.payPartial)} + shifts with no rate` : 'no pay rate set') : `est. ${money(g.pay)}`);
    if (g.notApproved) parts.push(`${g.notApproved} not approved`);
    return parts.join(' | ');
  });
  const out = [
    `${org.name} - hours for pay cycle ${lab.start} to ${lab.end}`,
    '',
    ...lines,
    '',
    `Guards: ${t.guards} | Total hours: ${h2(t.hours)} (${fmt.hoursMinutes(t.hours)})`,
  ];
  if (t.ot15 > 0.004 || t.ot2 > 0.004) out.push(`Overtime estimate: ${h2(t.ot15)} h x1.5, ${h2(t.ot2)} h x2`);
  const noRate = `${t.missingRate} shift${t.missingRate === 1 ? ' has' : 's have'} no pay rate`;
  if (t.pay != null) out.push(`Estimated gross pay: ${money(t.pay)}`);
  else if (t.payPartial > 0) out.push(`Estimated gross pay: ${money(t.payPartial)} so far (${noRate})`);
  else out.push(`Estimated gross pay: not available (${noRate}; set site or guard pay rates)`);
  out.push('Estimate only: before deductions; overtime per BC rules, final figures from your payroll provider.');
  if (t.notApproved) out.push(`Not yet approved: ${t.notApproved} shift${t.notApproved === 1 ? '' : 's'} (counted at scheduled times).`);
  if (t.notEnded) out.push(`Still to be worked: ${t.notEnded} shift${t.notEnded === 1 ? '' : 's'} (counted at scheduled times).`);
  return out.join('\n');
}

/**
 * Creates the cycle's messages: the owner summary (kind pay_summary) and one hours message per
 * guard (kind hours). Each gets a wa.me link (or WhatsApp API later through the adapter).
 */
async function prepareMessages({ org, user, date, ip, guards: includeGuards = true, owner: includeOwner = true }) {
  const report = await cycleReport({ org, date });
  const s = orgSettings(org);
  const adapter = adapterFor(org);
  const batch = crypto.randomUUID();
  const out = [];
  await withOrg(org.id, async (t) => {
    if (includeOwner) {
      const ownerTo = normalizePhone(s.payroll.ownerPhone, s.defaultCountryCode);
      const body = ownerMessage(org, report);
      const sent = await adapter.send({ to: ownerTo, body });
      // pay_summary may contain pay amounts (module "full"): only people who see rates see it.
      const [row] = await t('message_logs').insert({ org_id: org.id, guard_id: null, kind: isFull(org) ? 'pay_summary' : 'hours_summary', channel: adapter.channel,
        to: ownerTo, body, status: sent.status, link: sent.link ?? null, created_by: user.id, publish_batch: batch }).returning('*');
      out.push({ ...row, label: s.payroll.ownerName ? `Owner (${s.payroll.ownerName})` : 'Owner' });
    }
    if (includeGuards) {
      for (const g of report.guards.filter((x) => x.hours > 0)) {
        const to = normalizePhone(g.phone, s.defaultCountryCode);
        const gb = guardMessage(org, report, g);
        const gs = await adapter.send({ to, body: gb });
        const [r] = await t('message_logs').insert({ org_id: org.id, guard_id: g.id, kind: 'hours', channel: adapter.channel,
          to, body: gb, status: gs.status, link: gs.link ?? null, created_by: user.id, publish_batch: batch }).returning('*');
        out.push({ ...r, label: g.name });
      }
    }
  });
  await audit({ orgId: org.id, userId: user.id, action: 'payroll.messages', entity: 'pay_cycle', entityId: report.cycle.start, ip,
    meta: { cycle: report.cycle, batch, messages: out.length, hours: round2(report.totals.hours) } });
  return { report, batch, messages: out };
}

module.exports = { cycleReport, resolveCycle, guardMessage, ownerMessage, prepareMessages, isFull };
