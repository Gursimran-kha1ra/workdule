# Workdule backlog

Items agreed with the owner and parked until a later phase. Newest at the top.

## Done in Phase 3 (16 Dec 2026)
- 0. Time clock alerts: missed clock-in after 15 min (setting), badge on Time clock, on-screen alert while the shift runs, recorded once per shift, phone push built as a switch (PUSH_ALERTS=off).
- 0b. Address search: Canada only, results near your sites first, a list to pick from. (Suggestions while typing still open, see below.)
- 0c. Acknowledge / Acknowledged wording.
- 0d. Take shift, with checks first, first tap wins, Needs office check, Confirm / Edit / Unassign (guard gets a message), setting openShifts.mode = take | request.
- 0e. Guard pages on computers (tabs on top) and installable app (manifest, icons, offline page; no data cached).
- 1. Menu button + side panel below 1200 px.
- 2. Schedule filters drawer below 992 px.
- Payroll tab, two modules per company: **hours** (default, Trans World: guard hours messages + optional owner hours summary on WhatsApp) and **full** (built, switched off: BC overtime and pay estimates, owner pay summary). Switch with scripts/payroll-module.js.

## Done in Phase 4 (17 Dec 2026)
- Modules and plans (Basic / Premium), per-company module switches, Noorix Labs panel (new company, plan, switches, suspend), roles per company (HR etc.) with the "nobody gives more than they have" rules, Google address suggestions + satellite map (module google_maps).

## Still open
- **Hostinger + Neon go-live kit** (next): database SSL, alert polling that pauses when idle, a backup export command, alert job via cron instead of a timer, GO-LIVE doc. Domain decision needed.
- **Support access with the Owner's consent** (Noorix Labs opens a company to help, time-limited, logged). Not built: the panel shows counts only.
- **Billing** (plans have no prices in the app yet; invoice by hand).
- **Phase 5 premium guard modules** (design doc): licence upload, time-off and HR requests, forms, greeting/reminders/calendar cards, earnings + paystubs, time away. Each is a folder in src/modules.
- **Company settings page** for Owners (time-clock alert minutes, open-shift mode, address-search country) instead of scripts.
- **Paystubs: separate module, to attach later** (owner's decision, 16 Dec). Needs file storage first: Render's server disk is wiped on every deploy, so PDFs must go to object storage (e.g. S3-compatible) or the database. Plug-in shape: its own nav item, permission, routes and service; guards see only their own.
- **Phone push (PUSH_ALERTS=webpush):** after go-live on HTTPS. On iPhone only for Home Screen installs (iOS 16.4+).
- **Payroll export file** for the payroll provider, once you name the provider. Pay-cycle locking (approved → paid) if wanted.
- **Automatic WhatsApp sending** (WhatsApp Business API, Meta approval).
- Office grid on phones (day view): decide after the pilot.

---
# Original Phase 3 notes (kept for reference)
## For Phase 3

### 0. Time clock alerts (highest priority of this list)
- **Agreed:** 16 Dec 2026.
- **Problem:** the office gets no notification of anything. Late and pending clock-ins only show on the Time clock page after a refresh, and a guard who never clocks in is not flagged anywhere until someone notices. A missed clock-in means a site with no guard.
- **Agreed fix:**
  1. **Missed clock-in alert.** If no one has clocked in **15 minutes** after a published shift starts, alert that site's supervisor(s) and the office. The 15 minutes is an org setting (`timeclock.missedAlertMin` in `config/orgDefaults.js`), not hard-coded. It applies only to guards who are on the app; guards without a login are excluded, as on the Time clock page.
  2. **Count on the menu.** The Time clock tab shows a badge with how many items need attention: missed, late, or pending approval. It updates about every 60 seconds without a page refresh and respects `can()` (supervisors count only their own sites).
  3. **No alert for normal clock-ins.** On-time clock-ins stay on the screen only, to avoid alert fatigue.
  4. **Alert on the office screen.** When a new missed clock-in appears, show an on-screen alert (toast + browser notification if the user allows it) while Workdule is open. Show each shift once per user; don't repeat it on every poll.
  5. **Push to the supervisor's phone: build it, keep it OFF.** Add a `push` adapter (`off` | `webpush`) behind a `.env` switch, `PUSH_ALERTS=off`, like the login switches. It needs HTTPS and the live site, so it is tested only after go-live.
- **Design notes:**
  - Detection runs on the server once a minute (a small in-process job, per org with `withOrg`), not only when a browser is open. Otherwise a phone push would never fire at night.
  - Record each alert in a `shift_alerts` table (org_id, shift_id, kind, created_at, unique per shift and kind), with RLS like other tenant tables, so each shift alerts once.
  - Later options: email alerts (once SMTP is set up) and automatic WhatsApp (needs the WhatsApp Business service and Meta approval).
- **Files:** `src/services/timeclock.js` (an attention list built on `review()`), a new alerts service and job, `src/adapters/push/`, a new migration, `config/orgDefaults.js`, `config/nav.js` / `partials/nav.ejs` (badge), new `public/js/features/alerts.js`, `.env.example`, tests.
- **Done when:**
  - A published shift with no clock-in 15 minutes after its start shows in the badge and raises one on-screen alert for the office and that site's supervisor, and nobody else's.
  - A supervisor never sees another site's alerts, and another company never sees any.
  - On-time clock-ins raise nothing.
  - With `PUSH_ALERTS=off`, nothing is sent and nothing fails.

### 0b. Site address: show matches while typing
- **Reported:** 16 Dec 2026, adding a site while on site.
- **Problem:** typing "78 pacific" and pressing **Find from address** jumped to the United States. The lookup takes only the first result (`limit=1`), with no country or area bias, and there is no list of matches to choose from.
- **Agreed fix:**
  1. **Suggestions while typing:** a dropdown of matching addresses under the Address field; picking one fills the address and moves the pin.
  2. **Bias to the company's area:** prefer the org's country (Canada) and region first, from org settings, not hard-coded.
  3. **Always show a short list** to choose from, never jump to one result silently.
- **Provider decision needed at the start of Phase 3:**
  - Search-as-you-type is **not allowed** on the free OpenStreetMap service Workdule uses now (Nominatim's usage policy lists autocomplete as unacceptable use). So typing suggestions need a different provider behind the same geocoder adapter.
  - Candidates: **Google Places Autocomplete** (best Canadian address quality; needs a Google Cloud API key and a billing account), or a free/low-cost option such as Geoapify or Photon. Check current pricing and terms before choosing.
  - Quick fix that needs no new provider: bias Nominatim to Canada (`countrycodes` from org settings) and show up to 5 results to pick from when **Find from address** is pressed (allowed: one lookup per button press).
- **Files:** `src/adapters/geocoder/index.js` (new provider + `suggest()`), `src/controllers/officeController.js` (geocode), `public/js/features/site-map.js`, `src/views/partials/ui/location-picker.ejs`, `config/orgDefaults.js` (country/region bias), `.env.example` (API key), tests.
- **Done when:** typing "78 pacific" on a Trans World site shows Vancouver addresses first. Picking one sets the pin, and the pin can still be dragged.

### 0c. Guard shift confirmation wording
- **Reported:** 16 Dec 2026, testing as a guard.
- **Change:** the guard's button reads **Acknowledge** (now "Got it"). After tapping, the shift shows **Acknowledged** (now "Seen"). Use the same word on the office side: the schedule chip ("seen" → "acknowledged") and its screen-reader text. Update the help line on the guard page and the success message too.
- **Files:** `src/views/pages/guard/home.ejs`, `src/views/partials/ui/chip.ejs`, the flash message in `meController`, tests that look for the old wording.
- **Done when:** the words "Got it" and "Seen" no longer appear anywhere for shift confirmation.

### 0d. Open shifts: "Take shift" with automatic assignment
- **Reported:** 16 Dec 2026.
- **Now:** the guard taps "I can work this", which creates a request. Nothing changes on the schedule until the office approves it under **Requests**.
- **Wanted:**
  1. The guard's button reads **Take shift**.
  2. The shift is assigned to that guard immediately and the schedule updates by itself.
  3. The office is told: "Shift picked up: <guard>, <date/time>, <site>".
  4. The office can **check, edit, confirm or unassign**. Unassign puts the shift back to open and tells the guard.
- **Architect notes (agreed as conditions):**
  - **Run the normal checks first.** "Take shift" goes through `saveShift`, like everything else. If any **error** check fails (double booking, licence expired, inactive guard), the shift is **not** taken. The guard sees why and can send a request instead. Warnings (long stretch, short rest, overtime later) still allow taking it, but mark it **"Needs office check"**.
  - **First tap wins.** Two guards tapping at once must not both get it: lock the row and confirm it's still open inside the transaction. The second guard sees "Someone just took this shift".
  - **Org setting** `openShifts.mode`: `take` (instant, the new default) or `request` (office approves first, today's behaviour). Some companies or sites will want approval.
  - The office notification uses the Time clock alerts work (item 0): an on-screen alert plus a count on **Requests**, and phone push later when `PUSH_ALERTS` is on. Every take and unassign goes into the shift history and the audit log.
  - Unassigning a guard after they took the shift must send them a message (wa.me now, automatic later). Otherwise they show up for a shift they no longer have.
- **Office screen:** the Requests page becomes **Open shifts**, with tabs "Picked up (to confirm)" and "Requests". Each row has buttons: **Confirm**, **Edit** (opens the shift editor), **Unassign**.
- **Files:** `src/services/openShifts.js` (`take()`, `unassign()`), `src/services/shifts.js`, `meController`, `officeController`, `views/pages/guard/open-shifts.ejs`, `views/pages/office/requests.ejs`, `config/orgDefaults.js`, `config/permissions.js` (supervisors limited to their own sites), routes, tests. Add a cross-company test for the new routes.
- **Done when:**
  - Diya taps **Take shift** and it shows on the schedule as hers within one refresh, and the office sees a "Picked up" alert.
  - Two guards tapping together leaves exactly one assigned.
  - An expired licence blocks the take with the reason shown.
  - Unassign returns the shift to open and creates a message for Diya.

### 0e. Guard side: works well on computer and phone, installable like an app
- **Reported:** 16 Dec 2026.
- **Now:** guards log in on the website. Every guard feature already works on any device with the same login and permissions; nothing is phone-only. But the guard pages are designed for phones: on a computer they show as a narrow 520 px column with tabs at the bottom. There is no web app manifest, so "Add to Home Screen" gives a plain bookmark (generic icon, browser bars).
- **Agreed fix:**
  1. **Responsive guard layout.** Phones keep the bottom tabs. On tablets and computers (≥ 768 px), use a top bar with the same tabs, a wider content area, and shifts in a two-column list or week view.
  2. **Installable app (PWA).** Add a web app manifest (name "Workdule", company colour, icons) so "Add to Home Screen" opens full-screen with its own icon on iPhone and Android, plus a small service worker for an "offline, try again" page. Do **not** cache shift data offline: a guard must never act on an out-of-date schedule.
  3. **Clock-in from a computer:** keep it allowed, with the same rules (inside the radius, accuracy within 100 m). A laptop's Wi-Fi location is usually too vague, so it will mostly be refused or sent for approval, which is correct. The time clock already shows the accuracy, so the office can see it.
- **Not doing:** separate App Store / Google Play apps. The installable web app covers the pilot's needs for a fraction of the cost and upkeep. Reconsider only if push notifications on iPhone turn out unreliable in the alerts work (item 0).
- **Files:** `src/views/layouts/guard.ejs`, `public/css/components/guard.css`, new `public/manifest.webmanifest`, icons, `public/sw.js`, CSP check (service worker from 'self').
- **Done when:** a guard's pages look right at 390, 768 and 1280 px. On iPhone and Android, Add to Home Screen opens Workdule full-screen with its icon. All guard tests still pass.

### 1. Header: every tab reachable on narrower screens
- **Reported:** 16 Dec 2026, testing Phase 1 on the laptop (browser window about 716 px wide).
- **Problem:** the top navigation scrolls sideways with no visible scrollbar. On narrow windows, later tabs (Positions, Teams, Users, Messages, Time clock…) are cut off and look missing.
- **Agreed fix:**
  - Wide screens (≥ 1200 px): the full icon-over-label bar stays as it is, fixed at the top while scrolling.
  - Below 1200 px: a **Menu** button in the header opens a side panel (Bootstrap offcanvas) listing every tab, plus the user's name and Sign out.
  - The tab list still comes from `config/nav.js` filtered by `can()`. No separate mobile menu list.
- **Files:** `src/views/partials/nav.ejs`, `public/css/app.css`.
- **Done when:** at 390 px, 768 px and 1024 px widths every tab the role is allowed is reachable within one tap. Keyboard users can open the menu, it traps focus, and Esc closes it.

### 2. Schedule filters on mobile
- **Reported:** 16 Dec 2026.
- **Problem:** below 900 px the schedule's left filter panel (saved views, sites, positions, published/draft) is hidden with `display: none`, so phone users can't filter at all.
- **Agreed fix:** below 992 px the same panel becomes a slide-in drawer (Bootstrap `offcanvas-lg`), opened by a **Filters** button in the schedule toolbar. On desktop it stays as the collapsible side panel.
- **Files:** `src/views/pages/schedule/week.ejs`, `public/css/components/schedule.css`; `public/js/features/schedule-grid.js` should need no change, since the panel stays inside `#sched`.
- **Done when:** on a 390 px screen the Filters button opens the panel, filters apply instantly, and the drawer closes with its X or Esc.

### Note
The office screens (week grid, time clock, coverage) are built for laptops. On a phone they work but are cramped. The guard side (`/me`) is the real mobile experience. Making the office grid itself phone-friendly (for example a day view) is a bigger change; decide in Phase 3 whether it's needed.
