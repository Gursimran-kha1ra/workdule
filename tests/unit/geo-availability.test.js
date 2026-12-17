import { describe, it, expect } from 'vitest';
const { distanceM, checkPosition } = require('../../src/services/geo');
const { conflict, blockOn } = require('../../src/services/availability');
const { localToEpoch } = require('../../src/utils/time');

const site = { latitude: 49.2827, longitude: -123.1207, geofence_radius_m: 50 };
const at = (dLatM, dLngM, accuracy) => ({ lat: 49.2827 + dLatM / 111195, lng: -123.1207 + dLngM / (111195 * Math.cos((49.2827 * Math.PI) / 180)), accuracy });

describe('geofence', () => {
  it('measures metres', () => {
    expect(Math.round(distanceM({ lat: 49.2827, lng: -123.1207 }, at(0, 100)))).toBe(100);
    expect(Math.round(distanceM({ lat: 49.2827, lng: -123.1207 }, at(30, 40)))).toBe(50);
  });
  it('inside when distance minus accuracy is within the radius', () => {
    expect(checkPosition(site, at(0, 40, 5))).toMatchObject({ ok: true, reason: 'inside', distance: 40 });
    expect(checkPosition(site, at(0, 70, 25))).toMatchObject({ ok: true, reason: 'inside' }); // 70-25 = 45 <= 50
    expect(checkPosition(site, at(0, 120, 20))).toMatchObject({ ok: false, reason: 'outside', distance: 120 });
    expect(checkPosition({ ...site, geofence_radius_m: 10 }, at(0, 20, 15))).toMatchObject({ ok: true }); // 20-15 = 5 <= 10
    expect(checkPosition({ ...site, geofence_radius_m: 10 }, at(0, 30, 5))).toMatchObject({ ok: false });
  });
  it('refuses vague readings and missing positions; sites without a location are not checked', () => {
    expect(checkPosition(site, at(0, 10, 500))).toMatchObject({ ok: false, reason: 'imprecise' });
    expect(checkPosition(site, null)).toMatchObject({ ok: false, reason: 'no_position' });
    expect(checkPosition({ latitude: null, longitude: null, geofence_radius_m: 50 }, null)).toMatchObject({ ok: true, reason: 'no_site_location' });
  });
});

describe('availability', () => {
  const TZ = 'America/Vancouver';
  const iv = (date, s, e, endDate = date) => ({ start: localToEpoch(date, s, TZ), end: localToEpoch(endDate, e, TZ) });
  it('weekly whole-day blocks match the weekday only', () => {
    const rows = [{ weekday: 3, date: null, start_time: null, end_time: null }]; // Wednesday
    expect(conflict(rows, iv('2026-12-23', '06:00', '18:00'), '2026-12-23', TZ)).toBeTruthy(); // Wed
    expect(conflict(rows, iv('2026-12-24', '06:00', '18:00'), '2026-12-24', TZ)).toBeNull(); // Thu
  });
  it('a night shift starting Tuesday hits a Wednesday block after midnight', () => {
    const rows = [{ weekday: 3, date: null, start_time: null, end_time: null }];
    expect(conflict(rows, iv('2026-12-22', '18:00', '06:00', '2026-12-23'), '2026-12-22', TZ)).toBeTruthy();
  });
  it('time windows, including overnight ones', () => {
    const rows = [{ date: '2026-12-21', weekday: null, start_time: '22:00', end_time: '02:00' }];
    expect(conflict(rows, iv('2026-12-22', '01:00', '05:00'), '2026-12-22', TZ)).toBeTruthy();
    expect(conflict(rows, iv('2026-12-22', '02:00', '05:00'), '2026-12-22', TZ)).toBeNull(); // touching is fine
    expect(blockOn(rows[0], '2026-12-22', TZ)).toBeNull();
  });
});
