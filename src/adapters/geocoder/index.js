'use strict';
// Address -> coordinates. Every adapter implements
//   search(address, { countryCodes, box, limit }) -> [{ lat, lng, label }]   (one lookup per button press)
// and Google also implements search-as-you-type:
//   suggest(input, { sessionToken, countryCodes, box }) -> [{ placeId, main, secondary, text }]
//   details(placeId, { sessionToken }) -> { lat, lng, label }
// box = { s, w, n, e } around the company's sites (results nearby rank first), or null.
//
//   nominatim  OpenStreetMap's free geocoder. At most 1 request per second, a real contact email in
//              the User-Agent, no bulk lookups, and NO search-as-you-type (their policy forbids it).
//   google     Google Maps Platform (Places API (New) + Geocoding API), server key GOOGLE_MAPS_SERVER_KEY.
//              Used only for companies with the google_maps module on. Billed per request by Google.
//   off        no lookup; set the location with "Use my current location" or the map.
// Always check the pin on the map: any geocoder can land on the street, not the gate.
const env = require('../../config/env');

let http = (...a) => fetch(...a); // tests replace it with setFetch()
const timeout = () => AbortSignal.timeout(8000);

let last = 0;
const nominatim = {
  name: 'nominatim', suggests: false,
  async search(address, { countryCodes, box, limit = 5 } = {}) {
    const wait = 1100 - (Date.now() - last);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const q = new URLSearchParams({ format: 'jsonv2', limit: String(limit), q: address, addressdetails: '0' });
    if (countryCodes) q.set('countrycodes', countryCodes);
    // viewbox = left,top,right,bottom; a preference only (bounded=0): nearby results rank first
    if (box) q.set('viewbox', [box.w, box.n, box.e, box.s].map((v) => Number(v).toFixed(4)).join(','));
    const res = await http(`https://nominatim.openstreetmap.org/search?${q}`, {
      headers: { 'User-Agent': `Workdule/1.0 (${env.GEOCODER_EMAIL || 'contact not set'})`, Accept: 'application/json' },
      signal: timeout(),
    });
    if (!res.ok) throw new Error(`Address lookup failed (${res.status})`);
    return (await res.json()).map((h) => ({ lat: Number(h.lat), lng: Number(h.lon), label: h.display_name }));
  },
};

const off = { name: 'off', suggests: false, async search() { return []; } };

const regionList = (countryCodes) => String(countryCodes || '').split(',').map((c) => c.trim().toLowerCase()).filter((c) => /^[a-z]{2}$/.test(c)).slice(0, 15);

function google(key) {
  const googleError = async (res, what) => {
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch { /* not JSON */ }
    return new Error(`${what} failed (${res.status}${detail ? `: ${detail}` : ''})`);
  };
  return {
    name: 'google', suggests: true,
    // Geocoding API: one address -> matches. https://developers.google.com/maps/documentation/geocoding
    async search(address, { countryCodes, box, limit = 5 } = {}) {
      const q = new URLSearchParams({ address, key, language: 'en' });
      const regions = regionList(countryCodes);
      if (regions.length === 1) q.set('components', `country:${regions[0].toUpperCase()}`);
      if (box) q.set('bounds', `${box.s},${box.w}|${box.n},${box.e}`);
      const res = await http(`https://maps.googleapis.com/maps/api/geocode/json?${q}`, { signal: timeout() });
      if (!res.ok) throw await googleError(res, 'Google address lookup');
      const data = await res.json();
      if (data.status === 'ZERO_RESULTS') return [];
      if (data.status !== 'OK') throw new Error(`Google address lookup: ${data.status}${data.error_message ? ` (${data.error_message})` : ''}`);
      return data.results.slice(0, limit).map((r) => ({ lat: r.geometry.location.lat, lng: r.geometry.location.lng, label: r.formatted_address }));
    },
    // Places API (New) Autocomplete. Billed per request unless the session ends with details().
    // https://developers.google.com/maps/documentation/places/web-service/place-autocomplete
    async suggest(input, { sessionToken, countryCodes, box } = {}) {
      const body = { input, languageCode: 'en' };
      const regions = regionList(countryCodes);
      if (regions.length) body.includedRegionCodes = regions;
      if (sessionToken) body.sessionToken = sessionToken;
      if (box) body.locationBias = { rectangle: { low: { latitude: box.s, longitude: box.w }, high: { latitude: box.n, longitude: box.e } } };
      const res = await http('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST', signal: timeout(),
        headers: {
          'Content-Type': 'application/json', 'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat',
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw await googleError(res, 'Google address suggestions');
      const data = await res.json();
      return (data.suggestions || []).filter((s) => s.placePrediction).map(({ placePrediction: p }) => ({
        placeId: p.placeId, text: p.text?.text || '',
        main: p.structuredFormat?.mainText?.text || p.text?.text || '', secondary: p.structuredFormat?.secondaryText?.text || '',
      }));
    },
    // Place Details (New): ends the autocomplete session. Only the fields we need (cheapest tier).
    // https://developers.google.com/maps/documentation/places/web-service/place-details
    async details(placeId, { sessionToken } = {}) {
      const q = new URLSearchParams({ languageCode: 'en' });
      if (sessionToken) q.set('sessionToken', sessionToken);
      const res = await http(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?${q}`, {
        signal: timeout(), headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'id,formattedAddress,location' },
      });
      if (!res.ok) throw await googleError(res, 'Google place lookup');
      const p = await res.json();
      if (!p.location) throw new Error('Google returned no location for this place');
      return { lat: p.location.latitude, lng: p.location.longitude, label: p.formattedAddress || '' };
    },
  };
}

let fallback = env.GEOCODER === 'nominatim' ? nominatim : off;
let googleAdapter = env.GOOGLE_MAPS_SERVER_KEY ? google(env.GOOGLE_MAPS_SERVER_KEY) : null;
let browserKey = env.GOOGLE_MAPS_BROWSER_KEY || '';
const { isOn } = require('../../services/modules');

module.exports = {
  /** The adapter for this company: Google when its google_maps module is on and a server key is set. */
  forOrg(org) {
    return googleAdapter && isOn(org, 'google_maps') ? googleAdapter : fallback;
  },
  /** Is Google available for this company (module on AND key configured)? */
  googleFor: (org) => Boolean(googleAdapter && isOn(org, 'google_maps')),
  /** Browser key for the satellite map (Maps JavaScript API), or '' when this company has no Google maps. */
  mapKeyFor: (org) => (browserKey && isOn(org, 'google_maps') ? browserKey : ''),
  get name() { return fallback.name; },
  // --- tests
  use(a) { fallback = a; },
  useGoogle(serverKey, mapKey = '') { googleAdapter = serverKey ? google(serverKey) : null; browserKey = mapKey; },
  setFetch(fn) { http = fn || ((...a) => fetch(...a)); },
};
