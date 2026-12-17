'use strict';
// No permissions of its own: it changes HOW the site location picker works for this company.
// Noorix Labs pays Google per use, so it is a premium switch.
module.exports = {
  key: 'google_maps', label: 'Google address search and satellite map', plan: 'premium',
  description: 'Address suggestions while typing (Google Places) and a satellite map to place the site pin exactly. Without it: free OpenStreetMap search.',
  perms: {},
};
