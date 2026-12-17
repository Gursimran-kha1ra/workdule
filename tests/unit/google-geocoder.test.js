// Google adapter: the exact requests sent to Google (no network: fetch is replaced).
import { describe, it, expect, afterEach } from 'vitest';
const geocoder = require('../../src/adapters/geocoder');

const premium = { plan: 'premium', modules: {} };
const basic = { plan: 'basic', modules: {} };
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
let calls;
function fake(answer) {
  calls = [];
  geocoder.setFetch(async (url, opts = {}) => { calls.push({ url: String(url), opts }); return answer; });
}
afterEach(() => { geocoder.setFetch(null); geocoder.useGoogle(null); });

describe('which adapter a company gets', () => {
  it('Google only with the module on AND a server key', () => {
    geocoder.useGoogle(null);
    expect(geocoder.googleFor(premium)).toBe(false);
    geocoder.useGoogle('srv-key', 'map-key');
    expect(geocoder.googleFor(premium)).toBe(true);
    expect(geocoder.googleFor(basic)).toBe(false);
    expect(geocoder.googleFor({ plan: 'basic', modules: { google_maps: true } })).toBe(true);
    expect(geocoder.mapKeyFor(premium)).toBe('map-key');
    expect(geocoder.mapKeyFor(basic)).toBe('');
    expect(geocoder.forOrg(basic).name).not.toBe('google');
  });
});

describe('Google requests', () => {
  const box = { s: 48.9, n: 49.6, w: -123.4, e: -122.8 };
  it('autocomplete: Places API (New), key in a header, Canada only, biased to the sites box, session token', async () => {
    geocoder.useGoogle('srv-key');
    fake(json({ suggestions: [
      { placePrediction: { placeId: 'ChIJabc1234567', text: { text: '88 Pacific Blvd, Vancouver, BC, Canada' }, structuredFormat: { mainText: { text: '88 Pacific Blvd' }, secondaryText: { text: 'Vancouver, BC, Canada' } } } },
      { queryPrediction: { text: { text: 'pacific' } } },
    ] }));
    const out = await geocoder.forOrg(premium).suggest('88 pacif', { sessionToken: '0f8fad5b-d9cb-469f-a165-70867728950e', countryCodes: 'ca', box });
    expect(calls[0].url).toBe('https://places.googleapis.com/v1/places:autocomplete');
    expect(calls[0].opts.method).toBe('POST');
    expect(calls[0].opts.headers['X-Goog-Api-Key']).toBe('srv-key');
    expect(calls[0].opts.headers['X-Goog-FieldMask']).not.toMatch(/\s/);
    const body = JSON.parse(calls[0].opts.body);
    expect(body).toMatchObject({ input: '88 pacif', includedRegionCodes: ['ca'], sessionToken: '0f8fad5b-d9cb-469f-a165-70867728950e',
      locationBias: { rectangle: { low: { latitude: 48.9, longitude: -123.4 }, high: { latitude: 49.6, longitude: -122.8 } } } });
    expect(out).toEqual([{ placeId: 'ChIJabc1234567', text: '88 Pacific Blvd, Vancouver, BC, Canada', main: '88 Pacific Blvd', secondary: 'Vancouver, BC, Canada' }]);
    expect(calls[0].url).not.toContain('srv-key'); // never in a URL that could be logged
  });
  it('place details: only id, address and location; ends the session', async () => {
    geocoder.useGoogle('srv-key');
    fake(json({ id: 'ChIJabc1234567', formattedAddress: '88 Pacific Blvd, Vancouver, BC V6Z 2R6, Canada', location: { latitude: 49.2741, longitude: -123.1139 } }));
    const r = await geocoder.forOrg(premium).details('ChIJabc1234567', { sessionToken: '0f8fad5b-d9cb-469f-a165-70867728950e' });
    expect(calls[0].url).toMatch(/^https:\/\/places\.googleapis\.com\/v1\/places\/ChIJabc1234567\?/);
    expect(calls[0].url).toContain('sessionToken=0f8fad5b-d9cb-469f-a165-70867728950e');
    expect(calls[0].opts.headers['X-Goog-FieldMask']).toBe('id,formattedAddress,location');
    expect(r).toEqual({ lat: 49.2741, lng: -123.1139, label: '88 Pacific Blvd, Vancouver, BC V6Z 2R6, Canada' });
  });
  it('address search: Geocoding API with country and bounds; no match = empty list; errors are reported', async () => {
    geocoder.useGoogle('srv-key');
    fake(json({ status: 'OK', results: [{ formatted_address: '88 Pacific Blvd, Vancouver', geometry: { location: { lat: 49.27, lng: -123.11 } } }] }));
    const r = await geocoder.forOrg(premium).search('88 Pacific Blvd', { countryCodes: 'ca', box });
    const u = new URL(calls[0].url);
    expect(u.origin + u.pathname).toBe('https://maps.googleapis.com/maps/api/geocode/json');
    expect(u.searchParams.get('components')).toBe('country:CA');
    expect(u.searchParams.get('bounds')).toBe('48.9,-123.4|49.6,-122.8');
    expect(r).toEqual([{ lat: 49.27, lng: -123.11, label: '88 Pacific Blvd, Vancouver' }]);
    fake(json({ status: 'ZERO_RESULTS', results: [] }));
    expect(await geocoder.forOrg(premium).search('nowhere')).toEqual([]);
    fake(json({ status: 'REQUEST_DENIED', error_message: 'API key not valid' }));
    await expect(geocoder.forOrg(premium).search('x')).rejects.toThrow(/REQUEST_DENIED/);
    fake(json({ error: { message: 'Places API (New) has not been used in project' } }, 403));
    await expect(geocoder.forOrg(premium).suggest('abc')).rejects.toThrow(/403.*Places API/);
  });
});
