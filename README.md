# Workdule — Phase 4

Multi-company scheduling and payroll-hours app for security guard companies, by **Noorix Labs**. Trans World Security is organization #1.

**Phase 4** makes Workdule ready for more than one company (17 Dec 2026):

- **Modules.** Every feature belongs to a module in `src/modules/<name>/module.js` (core, timeclock, open_shifts, availability, requirements, payroll, google_maps). A module owns its permissions. When it is switched off for a company, `can()` says no to all of them, so menus, buttons, pages, guard tabs, dashboard cards and alerts all disappear together. **Switching off never deletes data**; switching back on brings everything back. To add a feature later, add a folder: the registry, the Norix panel and the Roles page pick it up, and a test fails until the module's page is in `tests/integration/phase4.test.js`.
- **Plans.** Basic (everything built so far) and Premium (adds Google maps; the Phase 5 guard features go here). In `src/config/plans.js`. Noorix Labs can also switch single modules on or off per company on top of the plan.
- **Noorix Labs panel** (root address, platform owner only): companies list, **New company** (creates the company and its Owner login, shows the first password once), plan, module switches, **suspend / reactivate** (you type the company address to confirm), and a history of your changes. Counts only: no guard names or pay.
- **Roles per company** (Roles page, Owner and Admin): change what a built-in role can do, for this company only, or make new roles such as **HR**. Rules, enforced on the server and tested:
  1. The **Owner** always has every office permission and cannot be edited.
  2. The **Guard** role is fixed.
  3. **Nobody gives more than they have**: you can only tick, give or edit permissions you hold yourself. Only an Owner makes an Owner.
  4. **Nobody edits their own role.**
  5. The company always keeps an active Owner.
  6. Every change is in the audit log.
  
  A role can be limited to **own sites** (like Supervisor). A login whose role was deleted gets no pages (a "No access yet" page, not an error loop).
- **Google address search and satellite map** (module `google_maps`, Premium or switched on per company). Address suggestions appear while typing on the site form, restricted to Canada and ranked near the company's sites. Picking one places the pin. A **satellite map** lets you drag the pin onto the gate or guard booth. The Google server key never reaches the browser. Without the module, or if Google fails, the free OpenStreetMap search and street map are used. Setup: **docs/GOOGLE-MAPS.md**.
  - Honest limit: Google does **not** make clock-in more accurate. Clock-in accuracy comes from the guard's phone GPS. Google makes the **site pin** accurate, which is half of the distance check.

**Gate status: passed.** 649 tests pass and lint is clean. I broke five rules on purpose: module switches ignored, anyone can give any role, people can edit their own role, the company cache not refreshed after a switch, and alerts ignoring the Time clock switch. The tests caught the first four straight away. The alerts break was missed at first; I added a test, and it now catches it. The browser check found one real bug (the panel's company page crashed); it is fixed and now tested. It also found that the satellite-map page blocked the app's service worker; that is fixed too. Not testable here: the real Google calls, because this sandbox cannot reach Google. The exact requests are unit-tested against Google's documented formats, and the fallback to the free map was checked in a real browser.

**Phase 3** (below) is unchanged except: Phase 3's "Organizations" console is now the Norix panel, and `scripts/prod-setup.js` still works (companies start on Basic).

**Phase 0** is the foundation: company isolation (three layers), login and roles, layouts from the prototype, the Trans World seed and cross-company tests.

**Phase 1** is the gate *"Trans World can build, check and publish a real week in Workdule, and guards see it on their phones"*:

- **Shift editor:** two-pane, like the prototype. Add, edit, duplicate, delete a draft, cancel a published shift. The "(next day)" badge and hours update live. It includes site with client caption, grouped positions with colours, guard or Open, team and a remark. The **Notes/post orders**, **Tasks** and **History** tabs sit on the right. Owners and admins also get the **pay-rate box**: site rate, guard rate, which one wins, bill rate, margin and override.
- **Checks:** double bookings, stretches over 12 h (shifts 30 min or less apart join), rest under 8 h, expired or expiring licences, inactive guards, open shifts, and **coverage gaps** against the client's requirements. They show on the grid (chip badges plus a checks panel), in the editor before saving ("Save anyway" is kept in History), and on the publish page.
- **Publish:** drafts become visible to guards, and pay and bill rates are frozen (override, else the higher of the site and guard rate). Changes to published shifts are queued. Each affected guard gets **one** message listing new or changed shifts and shifts taken off them. Messages are one-tap **wa.me** links, logged under **Messages**, where you mark them sent.
- **Client requirements** (add for a date range and chosen weekdays) and a **Coverage** page.
- **Manager coverage summary** in your handover format, with buttons to copy it or open it in WhatsApp.
- **Copy a week as drafts.** Same guards, and no duplicates.
- **Supervisors** add, edit and publish shifts only at the sites set on their user (Users → Supervises these sites).
- **Guard pay-rate history** (People → guard → Pay rates). Past shifts keep the rate in force on their date.
- **Two-step login (authenticator app)** is required for owners, admins and platform staff. It includes recovery codes, replay protection and admin reset.

**Office roles by job** (added 17 Dec 2026). Every rule is in `src/config/permissions.js`, so a change is one line.

| Role | Does | Doesn't |
|---|---|---|
| **Owner** | Everything, including company settings | — |
| **Admin** | Everything except company settings; adds users | — |
| **Account manager** | Clients, sites, **client requirements**, **billing and pay rates** (sees margins) | Shifts, hours, payroll |
| **Scheduler** | Shifts, **one-click drafts from requirements**, assigning guards, publishing, People (not logins), **approving hours**, open shifts | Any rates, clients, sites, requirements, payroll |
| **Payroll** | Own dashboard, Payroll tab, Time clock and rates **read-only**, **"Ask to verify"** a shift (the scheduler answers; approving answers it too) | Approving or changing hours, shifts, clients |
| **Supervisor** / **Guard** | As before (own sites / own shifts) | — |

Each office role gets **its own dashboard**: the Scheduler sees the week, missed clock-ins, payroll's questions and the drafts button; Payroll sees the cycle to pay and questions/answers; the Account manager sees requirements ahead, coverage gaps and sites missing a rate or location. The Owner and Admin see all three.

**Phase 3** adds payroll hours, alerts and your testing feedback:

- **Payroll tab** (owners and admins only), with **two modules chosen per company**:
  - **Hours (default, Trans World):** each guard's hours per pay cycle. **Prepare messages** creates each guard's hours text in the handover format (Gurpreet 1–15 Nov: 109.08 h, 109 h 05 min), plus an optional hours-only summary for the owner, as WhatsApp links. No pay amounts.
  - **Full payroll (built, switched off):** adds BC overtime estimates (1.5× over 8 h a day, 2× over 12 h, 1.5× over 40 h a Sunday–Saturday week), gross pay estimates and a pay summary for the owner. There is no tax, CPP or EI. Officers never see pay summaries. Switch a company with `node scripts/payroll-module.js --slug transworld --module full` (or `--module hours`); this also works in the Render Shell.
- **Time clock alerts:** a shift with no clock-in 15 minutes after it starts (a setting) raises an on-screen alert while the shift runs, with counts on the Time clock and Open shifts tabs. A server check every minute records each missed clock-in once. Phone push is built as a switch, `PUSH_ALERTS=off`, to be turned on after go-live.
- **Take shift:** guards take open shifts at once. Double bookings, expired licences and inactive guards block it. Long stretches, short rest and unavailable days still allow it, marked "Needs office check". If two guards tap at once, the first one wins. The office gets **Confirm / Edit / Unassign**; unassigning sends the guard a message. The setting `openShifts.mode = request` brings back "ask first".
- **Acknowledge / Acknowledged** wording; a **Menu** panel below 1200 px; a schedule **Filters** drawer on phones; **address search** limited to Canada with nearby results first and a list to pick from.
- **Guard pages on computers** (tabs on top) and **installable as an app** (Add to Home Screen; the offline page never caches shifts).
- **Paystubs** are a separate module, planned for later (docs/BACKLOG.md).

**Gate status: passed.** 546 tests pass, lint is clean, and the production dependencies have 0 known vulnerabilities. I broke three rules on purpose and the tests caught each one: first tap wins, officers not seeing the pay summary, and no pop-up after a shift ends. A browser check at 390, 820, 1280 and 1440 px found no JavaScript errors.

**Phase 2** adds the guard features: *"Guards use their phone for their own schedule, and clock in only at the site"*:

- **Confirm shifts:** an "Acknowledge" button (Phase 3 wording). The grid shows ✓ acknowledged. Changing the guard, date, times or site resets it.
- **Open shifts:** guards see open shifts that don't clash with their own and ask for them. **Requests** (office, or the site's supervisor) shows each request with its checks; give the shift to one guard and the others are closed. The guard is told at the next publish.
- **Can't work:** guards mark a date or a weekday, all day or between two times. Booking them then triggers a check ("marked themselves unavailable"). The office can view and add these too (People → guard → Can't work).
- **Clock in / out on the phone, at the site only.** The server checks the distance between the phone and the site pin against the site's radius (10–50 m), allowing for the phone's stated accuracy. Outside the radius: refused, showing the distance, with **Send clock-in for approval** plus a reason. Readings vaguer than 100 m are refused. Clock-out works anywhere but is flagged when away from the site or early. The server's clock sets the time, not the phone's.
- **Time clock (office):** shows only what needs attention: late, left early, outside the radius, waiting for approval, no clock-in. **Approve clocked times**, **Pay scheduled times**, **Correct times** (a reason is required, and what the phone sent is kept unchanged), or **No-show** (pays 0 h). Guards not on the app yet show as "Not on the app", and one button approves all of their shifts at the scheduled times. Supervisors approve only their own sites.
- **Site location:** on the site form, a map pin with **Find from address** (OpenStreetMap), **Use my current location**, drag to adjust, and a **radius slider from 10 to 50 m**. The Sites list shows which sites have a location.
- **Profile:** the guard's details, their pay rate, and a password change (which signs out their other devices).
- **Login switches** in `.env`, **all off by default (password only)**: `TWO_STEP=off|optional|required`, `EMAIL_LOGIN_CODE` (6-digit code by email), `USER_INVITES` (email link to set a password). A real email sender (SMTP) is included for when you turn them on. In production with `TWO_STEP` not `required`, owners see a warning bar and the server prints a warning.

**Gate status: passed.** 433 tests pass, and the cross-company walk covers every Phase 2 route. A Trans World guard trying to confirm, request or delete North Shore records from the phone gets 404 and nothing changes. Breaking the geofence, the "only your own shift" rule or the supervisor rule on purpose made the tests fail.

Phase 1 tests: 332 passed at the time. The cross-company walk now attacks the Phase 1 routes too. Key rules were checked by breaking them on purpose: the supervisor site rule, drafts hidden from guards, and RLS on a table. The tests failed each time, as they should.

---

## 1. Set up on Windows (one time)

Do this outside OneDrive. OneDrive syncing `node_modules` and database files causes corruption and slowness.

**1. Install Node.js 24 LTS.** Download the Windows installer (.msi) for **v24 LTS** from https://nodejs.org/en/download and keep the defaults. Node 22 also works, but it reaches end-of-life around April 2027 (see Decisions).

**2. Install PostgreSQL 16.** Use the Windows installer from https://www.postgresql.org/download/windows/. Keep port **5432**, and **write down the password you choose for the `postgres` user**. You can skip Stack Builder at the end.

**3. Unzip and install.** Open **PowerShell** and run:

```powershell
# allow npm's PowerShell scripts to run (one time; fixes "running scripts is disabled")
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned

New-Item -ItemType Directory -Force C:\dev | Out-Null
Expand-Archive "$env:USERPROFILE\Downloads\workdule-phase0.zip" -DestinationPath C:\dev -Force
cd C:\dev\workdule
npm install
code .
```

**4. Create your `.env` file.**

```powershell
Copy-Item .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Open `.env` in VS Code and change these values:

- `SESSION_SECRET`: paste the long random string printed by the command above.
- The login switches (`TWO_STEP`, `EMAIL_LOGIN_CODE`, `USER_INVITES`) can stay as they are: everything off, password only.
- `GEOCODER_EMAIL`: your email. OpenStreetMap's address lookup asks for a contact.
- `ENCRYPTION_KEY`: run `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` and paste the result. **Keep a copy in your password manager.** If you lose it, everyone has to set up two-step login again.
- `ADMIN_DATABASE_URL`: replace `CHANGE_POSTGRES_PASSWORD` with your `postgres` password.
- `CHANGE_app_password` and `CHANGE_owner_password`: choose two new passwords. Each one appears twice; use the same value in both places.
- `SEED_PASSWORD`: set a password for the demo logins, or leave it empty to get random ones printed once.

**5. Create the databases, tables and data.**

```powershell
npm run db:setup     # creates roles workdule_app + workdule_owner and databases workdule_dev + workdule_test
npm run db:migrate   # creates the tables, row-level security and grants
npm run db:seed      # Trans World from /data rosters + a fictional 2nd company + platform owner
npm test             # 433 tests, about 30 s
```

### Upgrading from Phase 2 (or the go-live kit)

```powershell
cd C:\dev\workdule       # unzip Phase 3 over the folder first (your .env is not in the zip)
npm install
npm run db:migrate
npm test
npm run dev
```

On Render: commit and `git push`. The database update runs automatically before the new version starts.

### Upgrading from Phase 1

```powershell
cd C:\dev\workdule       # unzip Phase 2 over the folder first (your .env is not in the zip)
npm install
```

Add these lines to `.env` (password-only login while you test):

```
TWO_STEP=off
EMAIL_LOGIN_CODE=false
USER_INVITES=false
GEOCODER=nominatim
GEOCODER_EMAIL=you@yourdomain.com
```

Then:

```powershell
npm run db:migrate
npm run db:seed        # optional: fresh demo data
npm test
npm run dev
```

### Upgrading from Phase 0

```powershell
cd C:\dev\workdule        # unzip Phase 1 over the Phase 0 folder first (your .env is not in the zip)
npm install
# add ENCRYPTION_KEY to .env (see step 4 above), then:
npm run db:migrate
npm run db:seed        # optional: fresh demo data (wipes the dev database)
npm test
```

## 2. Run it every day

```powershell
cd C:\dev\workdule
npm run dev          # restarts automatically when you change files in src/
```

You can also press **F5** in VS Code and choose *Workdule: start server*.

Then open one of these addresses:

| Address | What you get |
| --- | --- |
| http://localhost:3000 | Organization finder (type `transworld`) |
| http://transworld.localhost:3000/login | Trans World login. Chrome, Edge and Firefox resolve `*.localhost` on their own |
| http://localhost:3000/?org=transworld | Same company without subdomains (dev only) |
| http://northshore.localhost:3000/login | The fictional second company, used to try cross-company access |
| http://localhost:3000/login | Workdule staff (platform owner) |

**Logins** (all use `SEED_PASSWORD`):

| Email | Role | Lands on |
| --- | --- | --- |
| owner@transworld.test | Owner | Dashboard |
| admin@transworld.test | Admin | Dashboard, sees rates |
| officer@transworld.test | Scheduling officer | Schedule, **no rates** |
| supervisor@transworld.test | Supervisor (Gursimran) | Dashboard, My shifts |
| diya@transworld.test | Guard (Diya) | My shifts, clock in, open shifts, can't work, profile (phone layout) |
| admin@northshore.test | Admin, fictional company | — |
| owner@workdule.local | Platform owner (root address only) | Organizations |

**Login is password only** while `TWO_STEP=off` (the default). With `TWO_STEP=required`, owners, admins and the platform owner must set up an authenticator app at their first login (Google Authenticator, Microsoft Authenticator or 1Password) and save their recovery codes. Which roles must use it is set per organization in `settings.mfaRequiredRoles`.

**Try the guard side on your laptop (5 minutes)**
1. Log in as `admin@transworld.test`. Open **Sites → Main Site → Edit** and press **Use my current location** (allow location when the browser asks). Set the radius to 50 m and save.
2. As admin or officer, add a shift for **Diya** that started 5 minutes ago and publish it.
3. Open a **private window** at http://transworld.localhost:3000 and log in as `diya@transworld.test`. Press **Clock in**. It works, because your laptop is "at the site".
4. Back in the office window, open **Time clock**: Diya is "On shift". After she clocks out, approve.
5. To see a refusal, set Main Site's pin somewhere else on the map, save, and try again as Diya.

**On guards' phones:** browsers only share location over **HTTPS**. Phones can't use `http://` on your laptop's address, so phone testing starts once the site is online with HTTPS.

Password reset links are printed in the terminal (`MAILER=console`).

**Try Phase 1 in 2 minutes** (officer login): open **Schedule**, go to the week of Dec 21, and click **+** in any empty cell. Add a shift that overlaps the guard's existing one; the editor stops you and explains why. Save it anyway, then click **Publish schedule changes**. The message for the guard appears under **Messages**. The seed has no phone numbers, so add one under **People** to get a WhatsApp link.

**Other commands**

```powershell
npm run db:reset       # wipe and rebuild the dev database
npm run db:seed:no-demo  # seed without the fictional company
npm run test:watch     # re-run tests on save
npm run lint
```

---

## 3. How the code is organised

```
server.js                 start the app
src/
  app.js                  middleware order (commented step by step)
  config/                 env (validated), roles, permissions (THE map), nav, resources (CRUD definitions)
  policy/                 can(), requirePerm(), menuFor() - one policy, used by routes, menus, buttons, fields
  db/                     knex (app role), tenant.js (withOrg: sets app.org_id per transaction)
  middleware/             tenant (subdomain / ?org=), auth (session bound to company), csrf, locals, errors, rate limits
  models/                 BaseModel.forOrg(orgId) + one model per table
  services/               hours, payCycles, rates, checks, coverage, shifts, publish, summary, schedule,
                          timeclock, geo, openShifts, availability, loginCodes,
                          authService, passwordReset, mfa, totp, audit, rosterImport/
  controllers/            crudController (factory), shifts, schedule, coverage, messages, guardRates, me (guard phone),
                          office (time clock, requests, availability, geocode), mfa, auth, pages - thin
  routes/                 all routes in one file
  validators/             zod field types and auth schemas
  adapters/mailer/        console mailer; add SMTP/Postmark as one file
  adapters/messaging/     walink (wa.me links); WhatsApp Cloud API arrives as one more adapter
  adapters/geocoder/      nominatim (OpenStreetMap) address lookup; swap for a paid provider in one file
  config/features.js      login switches read from .env (TWO_STEP, EMAIL_LOGIN_CODE, USER_INVITES)
  config/orgDefaults.js   per-org defaults: week start, message wording, summary lines, two-step roles
  views/layouts/          app, auth, guard (mobile)
  views/partials/ui/      field, select, table, chip, kpi, modal, toast, empty-state, page-head
  views/pages/            auth (incl. two-step), dashboard, schedule (week, publish, summary), shifts (editor),
                          coverage (+ requirements), messages, guards (rates), crud (generic), platform, guard, errors
public/css                tokens.css (brand colour = one variable), app.css, components/
public/js                 app.js, core/ (toast, motion, form, http), features/ (schedule-grid, shift-editor, dashboard,
                          copy, messages, clock, site-map, availability-form)
db/migrations             6 migrations; db/rls.js = helper every future tenant table must use
db/seed-data              positions, import rules, Trans World config (aliases, files, corrections), demo company
data/                     your roster files (seed source)
tests/unit, tests/integration
docs/HANDOVER.md
```

**Add a simple list/add/edit/delete area** (for example, licences): write the migration (call `enableTenantRls`), create a `new BaseModel('licences')`, add one entry to `src/config/resources/index.js`, add one line to `config/nav.js` and to `config/permissions.js`. The routes, forms, validation, field-level permissions, flash messages, audit log and cross-company tests all follow from that.

### Company isolation: three locks

1. **Address.** `middleware/tenant.js` resolves the company from the subdomain before anything else. Sessions record their `orgId`, and `middleware/auth.js` treats a session presented at any other company's address as signed out. On localhost every company shares one cookie, so this check is what keeps them apart there.
2. **Code.** Every query goes through `Model.forOrg(orgId)`, which always filters by `org_id` and strips `org_id` and `id` from input. Composite foreign keys `(org_id, x_id)` make it impossible to attach a row to another company's site, guard or client, even through a bug.
3. **Database.** PostgreSQL row-level security, `FORCE`d, on every table with `org_id`. The app connects as `workdule_app`, which owns no tables and cannot bypass RLS. `withOrg()` sets `app.org_id` per transaction, so it never leaks to the next request on a pooled connection. With no company set, the app role sees zero rows.

`tests/integration/crossCompany.test.js` reads every route from the live router and attacks each one: anonymous access, a North Shore session at the Trans World address, a Trans World owner requesting North Shore ids (expects 404, an unchanged row, and no North Shore text in the page). New routes are covered automatically. `rls.test.js` fails if any `org_id` table lacks forced RLS.

---

## 4. Decisions, and where I pushed back

- **Node 24 instead of 22.** Node 22 has been out since April 2024, and LTS lines get about 30 months of fixes, so it reaches end-of-life around **April 2027**. You would ship on a runtime with no security fixes within months. The code runs and passes on both versions; install 24.
- **BC no longer changes clocks.** BC moved to permanent UTC−7 after March 8, 2026, so 1 Nov 2026 had no fall-back. Hours here use real instants in the org's timezone (`America/Vancouver`), so this is handled. Keep Node updated, because the timezone data ships inside Node. A test fails if your Node predates the change.
- **Two database roles.** A single role that owns the tables silently bypasses RLS. In that setup, the RLS in the plan would have been decoration.
- **Composite foreign keys.** The plan had none, and RLS alone does not stop a shift in company A from pointing at a site in company B.
- **CSRF.** I used a session (synchronizer) token instead of the `csrf-csrf` package. With server sessions it is simpler, and it is the pattern OWASP recommends first.
- **bcryptjs instead of bcrypt.** It is pure JavaScript, so there are no native-build failures on Windows. Hashes are compatible if you switch later.
- **Roster import bug fixed.** The Python importer mapped `Site (pre-show)` to *Show call*, because its "show" rule ran first. It is now *Day 1*. All import rules are data (`db/seed-data/import-rules.default.js`, stored per organization), not code.
- **`short` in the guard column means open.** The Nov 27 "Evening (additional)" row had *short* as the guard name. The Python app would have created a guard called "Short".
- **No fake rates.** The prototype's $22/$34 and guard rates were made up, so they are not seeded. Enter real rates under Sites (admin login).
- **Header totals.** The schedule header shows **booked** hours, which leaves out open posts: 381.5 h for Dec 21–27. Your 482 h figure includes the 16 open posts, and a test checks that 482 h figure.

### Phase 2 decisions

- **Switched-off features are settings, not commented-out code.** Commented code stops being tested and quietly breaks. With settings, every option keeps running in the tests, and turning one on is a one-line change in `.env`.
- **The radius allows for GPS error:** inside means "distance minus the phone's accuracy ≤ radius". A strict 10 m check without it would refuse guards standing at the post, because phones are commonly 5–20 m off outdoors and worse indoors.
- **Refused clock-ins can be sent for approval.** A hard block alone would leave no record that a guard with bad GPS showed up.
- **Clock-out is never blocked,** only flagged. A guard who forgot and is now on the bus must still be able to finish.
- **Clocked times pay only once approved,** as the handover rule says. "Pay scheduled times" exists because early clock-ins (05:52 for a 06:00 shift) shouldn't automatically become paid minutes. That's your policy call each time.
- **Guards without a login aren't flagged as missing clock-ins.** During the pilot most guards are still on paper; one button approves their scheduled times.
- **Emailed codes are limited to one a minute only while the last one is unused.** The first version blocked a guard for a minute after signing out and back in.

### Phase 1 decisions

- **Phase 1 scope was mine to define.** The plan and the handover say "five phases" but list only Phase 0. Payroll is Phase 2 in the plan, so Phase 1 is scheduling. Change it if you meant something else.
- **The import rule for generic "Night" rows was wrong in the handover.** "Number them 1 and 2 per date" made Jivenjot's Dec 9 evening shift a *Night 2*, but your own summary example calls it *2nd additional coverage*. Now a second Night row is *Night 2* only on days that also have a *Day 2*. Otherwise it is *Evening additional*, or *Overnight* if it starts at 23:00 or later. The rule lives in `import-rules.default.js`. With it, the Dec 9 summary matches your handover exactly.
- **No client requirements are seeded.** Your Python README's example requirements (24/7 × 1, 17:00–06:00 × 1, 23:00–07:00 × 1) reproduce the Dec 10 17:00–18:00 gap, but they also flag 10 other "gaps" in Dec 1–15. The client's evening start varies, so those requirements are wrong for most days. Seeding them would greet officers with false alarms. Enter the real ones under **Coverage → Client requirements** (date range plus weekdays makes it quick). A test uses the example requirements only to prove the Dec 10 finding.
- **Edits to a published shift apply immediately** and are queued for the next publish. The alternative, keeping an invisible draft copy until republish, is how Parim works, but it doubles the data model. Here the guard sees the truth at once and gets the message when you publish.
- **wa.me links, not automatic WhatsApp.** Automatic sending needs each company's own Meta Business number, an approved template, and encrypted API keys (the integrations work in Phase 2). The adapter interface is in place, so adding it is one file.
- **Messages are built inside the publish transaction.** That is correct for wa.me links, which only build text. Real sending must move to a background job (pg-boss) after commit, so a slow WhatsApp API can't hold the database. Do that with the WhatsApp adapter.
- **Stretches join when shifts are 30 minutes or less apart.** The handover says "under 30 min", but an 18:00 end and an 18:30 start would then be reported as "30 min rest" instead of a 17 h stretch.

## 5. Known risks and gaps

- **Going live: see [docs/GO-LIVE.md](docs/GO-LIVE.md)** (Render, `render.yaml`). Trade-off accepted for the pilot: Render has no Canadian region, so data is stored in Oregon (US). BC's private-sector law (PIPA) has no data-residency rule (that rule was for public bodies), but tell staff and check client contracts. If a client requires Canadian hosting, the same code runs on DigitalOcean (Toronto) or Azure/AWS Canada Central. The app refuses to start unless row-level security is really enforced for its database user (`src/db/safety.js`).
- **No phone numbers in the seed,** so every publish message shows "no phone number" until you add numbers under People. "Copy text" works meanwhile.
- **exceljs** has audit warnings in its zip dependencies. It is a dev dependency, used only to seed from your own files. The production dependencies have 0 known vulnerabilities (`npm audit --omit=dev`). Before accepting uploaded rosters, switch the reader or sandbox the import.
- **Rate limiting** uses memory, which is fine for one server. Move it to Postgres or Redis before running two app servers.
- **Mail** goes to the console. Add an SMTP or Postmark adapter before real users rely on password resets.
- **Phase 3 (payroll):** pay cycles (open → approved → exported → paid, locked after approval), guard hours messages in your WhatsApp format, an export file for your payroll provider, paystubs, BC overtime estimates, automatic WhatsApp sending, the expenses tab, and Excel import/export from the UI.
- **The geofence deters casual cheating; it isn't proof.** Fake-GPS apps exist. Every clock-in keeps the phone's position, its accuracy and the distance, so patterns show up (always exactly at the pin, always ± 1 m).
- **Address lookup uses OpenStreetMap's free service** (1 request per second, a contact email in `GEOCODER_EMAIL`). It can land on the street rather than the guard post, so always check the pin or use "Use my current location" at the post. The map tiles come from tile.openstreetmap.org too. That's fine for a few sites; with many companies, switch to a paid map provider (one adapter file).
- **Login switches are all off by default.** Before going live, set `TWO_STEP=required`, and set `MAILER=smtp` with a real `SMTP_URL` if you want emailed codes or invites. The app refuses to start in production with emailed codes or invites on but no mail sender.
- **Playwright and axe accessibility tests** are not set up yet. Each phase was checked by hand in a real browser (Chrome), but not with a screen reader.

## 6. Real-data checks (from HANDOVER.md) — all pass

- Dec 21–27 import: **57 shifts, 482 h, 16 open posts**
- Gurpreet, November 2026: **109.08 h + 59.42 h = 168.50 h**, using the agreed sign-out times (stored as approved time entries)
- All 359 imported rows map to a position, and the original roster label is kept
- Dec 10, 17:00–18:00 short one guard (with the example requirements from your Python README)
- The Dec 9 manager summary matches your handover example line for line

**Found in your real rosters by the new checks:** Samrid Siyal is double-booked on Sat Dec 12, with Day extra 10:00–18:00 and Show call 17:00–21:45. There are also 11 stretches over 12 h in Dec 7–13 (Jivenjot 19 h on Sun Dec 13, Diya 17 h on Thu Dec 10). Under BC rules, these are double-time hours your payroll provider must see.
