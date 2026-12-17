'use strict';
// Geofence maths. Distances in metres on a sphere (haversine): plenty for a 10-50 m radius.
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

function distanceM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const RULES = Object.freeze({
  MAX_ACCURACY_M: 100, // readings vaguer than this are refused: "move outside, turn on precise location"
});

/**
 * Is the phone at the site? The phone reports its position and how sure it is (accuracy, metres).
 * Inside when (distance - accuracy) <= radius, i.e. the guard COULD be inside the circle.
 * @returns {{ ok: boolean, reason: 'inside'|'outside'|'imprecise'|'no_site_location'|'no_position', distance: number|null }}
 */
function checkPosition(site, pos, rules = RULES) {
  if (site.latitude == null || site.longitude == null) return { ok: true, reason: 'no_site_location', distance: null };
  if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return { ok: false, reason: 'no_position', distance: null };
  const distance = Math.round(distanceM({ lat: Number(site.latitude), lng: Number(site.longitude) }, pos));
  const accuracy = Number.isFinite(pos.accuracy) ? pos.accuracy : rules.MAX_ACCURACY_M;
  if (accuracy > rules.MAX_ACCURACY_M) return { ok: false, reason: 'imprecise', distance };
  return { ok: distance - accuracy <= site.geofence_radius_m, reason: distance - accuracy <= site.geofence_radius_m ? 'inside' : 'outside', distance };
}

module.exports = { distanceM, checkPosition, RULES };
