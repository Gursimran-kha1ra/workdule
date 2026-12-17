# Workdule handover

Dec 16, 2026 · @Khaira

## How to start the new chat

The new chat starts with no memory of this one. Give it three things: the zip file, the links below, and the starter prompt.

1. Attach **Workdule\_handover.zip**. It contains the prototype page, the Python app, the roster files and a copy of this handover as text.
2. Keep these links handy. The new chat can read them if they are pasted in:
   - Prototype: [Workdule UI prototype](https://claude.ai/artifact/5CVEBaGppdmrZ4bLd8SPoL)
   - Plan: [Workdule build plan](https://claude.ai/artifact/KsQ5ZuzhPWKZFT9fLMxa8y)
   - This handover: [Workdule handover](https://claude.ai/artifact/3BP7L6khzbsaBRkdRk9meG)
3. Paste this as the first message:

```text
I'm building Workdule, a multi-company scheduling and payroll-hours web app for security guard companies. My own company, Trans World Security, is the first customer.

Attached: Workdule_handover.zip. Read HANDOVER.md first, then prototype/index.html (the approved UI) and the build plan link below.
Plan: https://claude.ai/artifact/KsQ5ZuzhPWKZFT9fLMxa8y
Prototype: https://claude.ai/artifact/5CVEBaGppdmrZ4bLd8SPoL

Stack is decided: Node.js 22 + Express 5, MVC, EJS views, Bootstrap 5 + custom CSS, vanilla JS modules, PostgreSQL + Knex. Reusable code: BaseModel scoped by org_id, CRUD controller factory, one can() policy, services for business rules, adapters for WhatsApp and payroll, UI partials. No hard-coding.

Start Phase 0 from the plan: repo structure, migrations, tenant middleware (subdomain, ?org= on localhost), login and roles, layouts and UI partials matching the prototype, seed Trans World from the roster files, cross-company access tests. Give me a zip I can run in VS Code on Windows, with exact commands.

Act as a brutally honest senior software architect: challenge my ideas when they are wrong.
```

## Business context

Trans World Security (Vancouver, BC) runs guard coverage for the client **Cirus**: the **Main Site** (88 Pacific Blvd), and earlier the **Cirque PNE Lot**. Rosters have been built in Excel, and pay hours sent to guards as WhatsApp texts.

**Coverage model at Main Site**

| Term used | Meaning | Shift types |
| --- | --- | --- |
| 1st coverage (24/7) | One guard on site at all times | Day 1 (usually 06:00–18:00) + Night 1 (18:00–06:00) |
| 2nd 24/7 coverage | A second all-day guard, mostly weekends or busy days | Day 2 + Night 2 |
| Evening additional (2nd coverage) | A second guard from the client’s start time (17:00, 17:30 or 18:00) until the next morning | Evening additional; two rows mean one stretch, first start to last end |
| 3rd coverage | Overnight guard | Overnight, always 23:00–07:00 |
| Show calls | Event staffing, separate from site coverage | Show call, Show call – supervisor |

**Rules learned from real rosters**

- The client sends required coverage times per date. The roster is checked against them, and any short window is a gap.
- The evening additional normally ends at the client’s time (often 06:00). When the morning manager or day guard arrives late, it is extended to that arrival, and the reason is noted.
- Gursimran is the usual Day 1 guard and the **show-call supervisor**. On show days (Wed–Sat) he works the site from 06:00, then switches to supervisor 15 minutes before the show starts. Someone covers Day 1 from then until 18:00.
- Guards often work 13–19 h stretches (site shift + show call, or an extended night). In BC, overtime applies after 8 h and double time after 12 h, so these are flagged.
- Pay cycles are semi-monthly: 1–15 and 16–end of month.

**Guards in recent rosters:** Gursimran, Diya, Manpreet, Jivenjot, Maavi, Aryan, Amandeep Kaur, Arman, Gurleen, Karnveer, Charan, Ankit, Samrid Siyal, Amitoj, Jaspreet, plus show-call staff. Gone: Manjinder, Gurpreet (after Nov), Taniya. Name aliases: Karanveer = Karnveer, Mani = Manjinder, Preeti = Jaspreet.

## Decisions already made

| Area | Decision |
| --- | --- |
| Product | Workdule: one web app for many security companies, each with its own login address, users and data. Trans World is organization #1. |
| Login | Pick the company on workdule.com, then sign in at **transworld.workdule.com** (not workdule.transworld.com). Custom domains later. |
| Roles | Platform owner, Org owner, Org admin, Scheduling officer, Supervisor, Guard. Officers never see pay or bill rates. |
| Stack | Node.js 22, Express 5, MVC, EJS + layouts, Bootstrap 5.3 + Bootstrap Icons from node\_modules, custom CSS tokens, vanilla JS modules, PostgreSQL 16 + Knex, express-session + connect-pg-simple, bcrypt, helmet, CSRF, rate limiting, zod, pg-boss, exceljs, Vitest/Supertest/Playwright. |
| Code style | Reusable: BaseModel with `forOrg(orgId)`, CRUD controller factory, single `can()` policy map that also builds the menu, services for rules, adapters for outside systems, UI partials for every repeated element. No hard-coded lists; positions, nav and pay modes are data. |
| Data isolation | org\_id on every table, scoped models, PostgreSQL row-level security, automated cross-company tests. |
| Rates | Site has a guard pay rate and a client bill rate. Guard has a personal rate with history. Shift rate = override, else higher of site and guard rate, frozen when published. |
| Payroll | Workdule outputs approved hours. Per-org mode: text the owner a summary, or export a file; payroll-software integration later. No tax, CPP or EI calculation in Workdule. |
| Paystubs | Per pay run. Manual PDF/ZIP upload matched by employee number, or pulled from an integration later. Guards see only their own. |
| Messages | Guard hours text per pay cycle, via each org’s WhatsApp number (approved template outside 24 h) or a wa.me link. |
| UI | Parim-style week grid (person rows × days), left filters, open-shifts row, striped DRAFT chips, Publish button with count, two-pane shift editor. WCAG 2.2 AA, reduced-motion respected. |
| Rollout | Five phases with gates; other companies join only after Trans World runs two full pay cycles plus a security and privacy review. |

## What exists now

| Item | Where | Status | Use in the new build |
| --- | --- | --- | --- |
| UI prototype (Bootstrap 5, custom CSS, JS) | [link](https://claude.ai/artifact/5CVEBaGppdmrZ4bLd8SPoL); zip: `prototype/index.html` | Approved direction. Views for admin, officer, guard phone, platform, login flow | Source for layouts, CSS tokens and partials; its helpers (`effectiveRate`, `longStretches`, `shiftHours`) move to services |
| Build plan | [link](https://claude.ai/artifact/KsQ5ZuzhPWKZFT9fLMxa8y) | Done | The roadmap and architecture |
| Python app “guard-scheduler” (Flask + SQLite) | zip: `python-app/` | Runs on the Windows laptop. Schedule, checks, coverage, guards CRM, payroll messages, WhatsApp, Excel import/export | Reference for logic and the Excel importer; not the final product |
| Roster files | zip: `data/` | Nov 2026 master (190 shifts), Nov 23–Dec 6, Dec 7–20, Dec 21–27 (updated with Day 1/2, Night 1/2 and show-call supervisor rows) | Seed data for Trans World |
| Node.js MVC version | – | Only started (packages chosen), then paused; nothing to carry over | Start fresh from the plan |

**Test figures from real data** (good for automated tests):

- Gurpreet, November 2026: 109.08 h (1–15 Nov) + 59.42 h (16–30 Nov) = **168.50 h**, using his agreed sign-out times (Nov 15 08:30, Nov 19 08:40). He was paid 65 h 45 min, leaving 102 h 45 min owed.
- The Dec 1–15 coverage check finds Dec 10 17:00–18:00 short one guard (Charan arrived 18:00).
- Dec 21–27 import: 57 shifts, 482 h, 16 open posts.

**Running the Python app (Windows):** `.venv\Scripts\activate` then `flask --app run run`, open http://127.0.0.1:5000. The project folder is under OneDrive, which can corrupt the database file. Move it to `C:\workdule`. Change the admin password, which was shared in chat.

## Domain rules the code must follow

- **Overnight:** an end time at or before the start means the next day. A shift belongs to the date, and the pay cycle, it starts on.
- **Pay hours:** approved actual sign-in and sign-out times win over scheduled times. Unpaid break minutes are subtracted. No-show and cancelled shifts pay 0 h.
- **Rate:** an override wins, otherwise the higher of the site rate and the guard’s rate on that date, frozen when published. The client bill rate is stored alongside it.
- **Checks:**
  - the same guard booked twice
  - a continuous stretch over 12 h, where shifts under 30 min apart join
  - rest under 8 h
  - open shifts and coverage gaps against the client’s requirements (show calls don’t count as site coverage)
  - an expired licence
- **Overtime:** BC 1.5× after 8 h a day and 2× after 12 h. The app flags and estimates; the payroll provider decides.
- **Publishing:** drafts are hidden from guards. Publishing messages each affected guard once.
- **Roster import labels:** map Day, Day1, “Day (extra)”, Night, Night2, “Evening (additional)”, Overnight, EVENT, “Show - supervisor” and similar onto the standard shift types. Number generic Day and Night rows 1 and 2 per date. Keep the original label. Identical open rows in one file are all kept.
- **WhatsApp:** free-form text only within 24 h of the guard’s last message; otherwise an approved template whose values contain no line breaks.

**Guard hours message format** (one per guard per cycle):

```text
Pay cycle 1 Nov to 15 Nov 2026 - Gurpreet

Wed 04 Nov | Main Site | 18:00 - 07:45 | 13.75 h
Thu 05 Nov | Main Site | 18:00 - 07:00 | 13 h
...

Total hours: 109.08 (109 h 05 min)

Please reply if anything is wrong. - Trans World Security
```

**Manager coverage summary format** (one block per date):

```text
Wed Dec 9
24/7 coverage - Gursimran, Samrid
2nd additional coverage - 17:00 to 07:00 - Jivenjot (client required until 06:00, extended 1 hour because the manager arrived late)
Overnight - Manpreet
```

Use “2nd 24/7 coverage - starts …, ends …” on days with Day 2 and Night 2. Names only on the 24/7 lines; start and end times on the additional line.

## Working preferences and environment

- **Advice style:** brutally honest. Say when an idea is wrong, risky or not worth it, and give the better option.
- **Delivery:** runnable code as a zip, with exact terminal commands for Windows. Explain briefly, without long recaps.
- **Work style:** often talks by voice and goes date by date or step by step. Confirm each step before moving on when reviewing schedules.
- **Computer:** Windows laptop, VS Code, Python 3.13 installed. Node.js still needs installing (v22 LTS). The project path is currently `C:\Users\22100\OneDrive\Desktop\noorix-works\workdule\`; recommend moving it outside OneDrive.
- **Design:** Bootstrap 5 + custom CSS + subtle JS animation, matching the prototype. Accessible by default.

## Open questions and next tasks

Three answers are still needed. Phase 0 can start without them, but they shape Phases 2 and 4.

- [ ] Is workdule.com available, and is the name clear of trademarks?
- [ ] Which payroll provider does Trans World use (import file or API)?
- [ ] Who builds it: owner with Claude, a hired developer, or both?

**Phase 0 tasks** (gate: cross-company access tests fail as they should):

- [ ] Install Node.js 22 LTS and PostgreSQL 16 locally (or a free hosted Postgres)
- [ ] Repository and folder structure from the plan; lint, format and test setup
- [ ] Knex migrations: organizations, users, guards, guard\_pay\_rates, clients, sites, positions, teams, shifts
- [ ] Tenant middleware (subdomain; `?org=` on localhost) and BaseModel `forOrg()`
- [ ] Login, logout, password reset, sessions, roles, `can()` policy that also builds the menu
- [ ] Layouts and UI partials from the prototype (nav, field, select, table, modal, chip, KPI, toast) and CSS tokens
- [ ] Seed Trans World from the roster files in `data/`
- [ ] Cross-company access tests on every route
