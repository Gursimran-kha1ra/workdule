# Google maps for site locations (Phase 4)

What it does: on the **site form**, address suggestions appear while you type, and a **satellite map** lets you put the pin on the gate or guard booth. That pin plus the radius is what clock-in checks against.

What it does **not** do: make the guard's phone more accurate. Clock-in accuracy comes from the phone's GPS (usually 5–20 m outdoors). A precise pin removes the other half of the error.

## Cost (checked 17 Dec 2026, Google's price list, USD)

Each Google product has its own free amount every month. After that, Google bills per 1,000:

| What Workdule uses | Free per month | After that |
|---|---|---|
| Autocomplete Requests (each suggestion while typing) | 10,000 | $2.83 / 1,000 |
| Autocomplete session that ends with a pick | free | — |
| Place Details Essentials (the picked address's location) | 10,000 | $5.00 / 1,000 |
| Geocoding ("Find from address" button) | 10,000 | $5.00 / 1,000 |
| Dynamic Maps (each time the satellite map opens) | 10,000 | $7.00 / 1,000 |

Setting up a site uses roughly 5–15 suggestions, 1 detail and 1 map load. Dozens of companies would stay inside the free amounts. **Google still needs a billing account with a card**; set a budget alert (step 6).

Prices change. Check https://developers.google.com/maps/billing-and-pricing/pricing before you rely on them.

## Set up (about 20 minutes, in a browser)

1. Go to https://console.cloud.google.com/ and sign in with the **Noorix Labs** Google account, not a personal one.
2. **Create a project** called `workdule`.
3. **Billing** → link a billing account (card required).
4. **APIs & Services → Library**. Enable these three:
   - **Places API (New)**: not the old "Places API".
   - **Geocoding API**
   - **Maps JavaScript API**
5. **APIs & Services → Credentials → Create credentials → API key**. Make **two** keys:
   - **Server key** → `GOOGLE_MAPS_SERVER_KEY`
     - API restrictions: Places API (New) and Geocoding API only.
     - Application restrictions: none, or your server's IP address if your host gives you a fixed one. Hostinger shared hosting usually does not.
     - This key never leaves the server.
   - **Browser key** → `GOOGLE_MAPS_BROWSER_KEY`
     - API restrictions: Maps JavaScript API only.
     - Application restrictions: **Websites**, add `https://*.workdule.ca/*` (your real domain) and, for testing, `http://*.localhost:3000/*`.
     - This key is visible in the page, which is normal for this key. The website restriction is what protects it.
6. **Billing → Budgets & alerts**. Create a budget of, for example, $10 a month with email alerts at 50%, 90% and 100%.
   - A budget alerts you; it does **not** stop the spending.
   - To set a hard limit: **APIs & Services → each API → Quotas**, and lower the requests per day (for example, 500 a day for Autocomplete).
7. Put both keys in `.env` (locally) or in the host's environment settings (live). Restart the app.
8. Switch the module on for a company: **Norix panel → Companies → the company → "Google address search and satellite map" → On → Save**. Premium companies have it on already.

## Check it works

- Open **Sites → a site → Edit** and type `88 Pacific`. Suggestions should appear under the Address field. Pick one, and the pin moves to it on a satellite map.
- If the map shows "Satellite map not available right now; showing the street map":
  - The browser key is wrong.
  - Or the key's website restriction does not include this address.
  - Or the Maps JavaScript API is not enabled.
  - Press F12 → Console to see Google's exact message.
- If typing shows "Address suggestions are not available right now (…)", the text in brackets is Google's reason. It is usually "API key not valid", or "Places API (New) has not been used in project…", which means it is not enabled.

## Where it is in the code

- `src/adapters/geocoder/index.js`: the Google calls (`suggest`, `details`, `search`) and the free OpenStreetMap fallback.
- `src/controllers/officeController.js`: `placeSuggest` and `placeDetails`, behind `sites.manage` and a rate limit of 120 a minute per user.
- `src/middleware/maps.js`: switches on the satellite map and the stricter-but-wider security policy (CSP) Google needs, on the site form only.
- `public/js/features/site-map.js`: Google map or Leaflet map, and the suggestion list.
- `src/modules/google_maps/module.js`: the switch.
