# Server booking rules and a data window (B3c) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server refuses double bookings and visits outside opening hours, bootstrap sends a bounded window of visits, and every screen that needs older visits fetches them.

**Architecture:** A Postgres exclusion constraint guards against overlaps; `/sync` checks opening hours in the clinic's time zone. Bootstrap sends −60/+90 days plus per-patient last and next visits and a few totals in `meta`. One range endpoint serves the browser's `loadAppointments()`, which the patient page, schedule, booking form, Reports and the export call in live mode.

**Tech Stack:** Node 24, Fastify 5, `pg`, PostgreSQL 16 (`btree_gist`); plain-JS ES modules with Vite 6; Playwright for one-off checks.

**Spec:** `docs/superpowers/specs/2026-12-21-server-booking-rules-design.md`

## Global Constraints

- No new npm dependencies, and no `package.json` edits.
- The demo (port 5173, `LIVE` false) behaves exactly as before. Every new browser path is behind `LIVE` from `src/config.js`.
- Stage only with `bash .claude/skills/clinicdev/scripts/safe-stage.sh <files…>`. Never stage `scripts/`, `.claude/`, `.runtime/`, `dist/`, `.superpowers/`, `package-lock.json`, `server/package-lock.json` or `server/.env`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit on the current branch, `b3c`. Never push.
- The self-check uses only `TEST_DATABASE_URL`. Browser checks run against the local live app at `http://localhost:5174`. Sign in as the Admin login in `.runtime/test-logins.txt`; never print or copy the password anywhere.
- One-off browser scripts go in `.runtime/pw/<name>.mjs`, print one JSON line, and are deleted afterwards. Block Google Fonts with `ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort())`. Collect `console` errors and `pageerror`.
- Window: from the start of the day 60 days ago to the end of the day 90 days ahead, in the clinic's `timezone`.
- Range requests: at most 400 days each.
- Exact refusal copy:
  - overlap (409): `That time was just taken. Pick another one.`
  - closed day (400): `The clinic is closed on <Weekday>s.`
  - clinician's day off (400): `<clinician name> doesn't work on <Weekday>s.`
  - before opening (400): `The clinic opens at <HH:MM> (clinic time).`
  - after closing (400): `The clinic closes at <HH:MM> (clinic time).`
  - lunch (400): `That time overlaps the lunch break, 12:30–13:30 (clinic time).`
  - in the past, new visits only (400): `That time has already passed. Pick a later one.`
  - range too long (400): `Ask for at most 400 days at a time.`
  - load failed (toast): `Couldn't load older visits. Try again.`
  - patient page while loading: `Loading visits…`; booking form while loading: `Checking free times…`
  - Settings time-zone hint, live only: `Bookings are checked against opening hours in this time zone.`

## Review Focus

1. A refused save reloads bootstrap (`initLive`), which replaces `state`. The loaded-range memory must reset with it, or screens believe older visits are loaded when they are not. Task 3 tests this.
2. Weekday and clock time are taken in the clinic's time zone, not UTC: 09:00 Monday in Kolkata is 03:30 UTC Monday, and 05:00 Sunday in Kolkata is 23:30 UTC Saturday. Task 1 tests this.
3. A status-only change can re-enter the overlap guard (bringing back a cancelled visit) but must never trip the hours or past rules. Task 1 tests this.
4. The same visit loaded twice, by the patient page and then by an overlapping schedule range, must not appear twice in `state.appointments`. Task 3 tests this.
5. Resizing a past visit (a `dur`-only patch) is checked for hours and overlap but not the past rule. Task 1 tests this.

---

### Task 1: Booking rules on the server

**Files:**
- Create: `server/migrations/004_booking_rules.sql`
- Create: `server/src/booking.js`
- Modify: `server/src/data.js` (`applyChanges`, where appointments are upserted and patched)
- Modify: `server/src/index.js` (error handler)
- Test: `server/src/selfcheck.js`

**Interfaces:**
- Consumes: `Refused(status, message)` from `server/src/data.js`; `inClinic` from `server/src/db.js`.
- Produces: `assertBookable(db, clinic, appt, { isNew, now })` in `server/src/booking.js`. It returns `Promise<void>` and throws `Refused(400, …)` with the copy above. `appt` has `{ start (ms), dur (min), clinicianId }`. `clinic` is the clinic row (`timezone`, `hours`, `slot_mins`). It runs the past rule only when `isNew`.

- [ ] **Step 1: Check `btree_gist` can be created by the app's role.** Run, from `server/`, a one-off `node --env-file=.env -e` that runs `CREATE EXTENSION IF NOT EXISTS btree_gist` against `TEST_DATABASE_URL`. Expected: no error. If it fails, stop and report BLOCKED with the error.
- [ ] **Step 2: Write the failing self-check checks** in `server/src/selfcheck.js`, after `'the screens send only what changed'`. First set the test clinic A to `timezone = 'Asia/Kolkata'`, with hours Mon–Sat 09:00–18:00 and Sunday closed, and give one clinician `days` Mon–Fri. Use a future Monday and Saturday found from the clock. The checks:
  - `'a double booking is refused'`: upsert two overlapping visits for one clinician in two `/sync` calls. The second gets 409 with the overlap copy, and only one row exists.
  - `'two bookings of one slot at once: one wins'`: `Promise.all` of two `/sync` calls for the same slot gives statuses `[200, 409]` in either order.
  - `'bringing back a cancelled visit into a taken slot is refused'`: patch `status: 'booked'` on a cancelled visit whose slot is now taken. Expect 409.
  - `'opening hours are checked in clinic time'`: 400 with the exact copy for a Sunday, a Saturday for the Mon–Fri clinician, 08:45 start, a 30-minute visit at 17:45, and 12:15 for 30 minutes. 200 for Monday 09:00 Kolkata (03:30 UTC).
  - `'old visits stay editable'`: an imported visit from more than a week ago, set at 07:00 clinic time by direct SQL, accepts a `status: 'done'` patch, and a `dur`-only patch that stays inside hours. A new visit in the past is refused with the past copy.
- [ ] **Step 3: Run it and watch it fail.** Run `cd server && npm run check`. Expected: `"ok":false` at `a double booking is refused`. Without the guard the second booking saves.
- [ ] **Step 4: Write the migration.** `CREATE EXTENSION IF NOT EXISTS btree_gist;` then `ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap EXCLUDE USING gist (clinic_id WITH =, clinician_id WITH =, tstzrange(start_at, start_at + dur_mins * interval '1 minute', '[)') WITH &&) WHERE (status NOT IN ('cancelled', 'no_show'));`
- [ ] **Step 5: Map `23P01` to 409** with the overlap copy in `server/src/index.js`, ahead of the general `/^(22|23)/` rule.
- [ ] **Step 6: Write `assertBookable` and call it in `applyChanges`**: for every upserted appointment (`isNew` true), and for every appointment patch that contains `start`, `dur` or `clinicianId` (`isNew` false; merge the patch over the stored row first). Weekday and clock time come from the clinic's `timezone`, in SQL (`AT TIME ZONE`) or with `Intl`. The rules are those of `hoursFor()` in `src/core/select.js:67-78`. Load the clinic row once per `/sync`.
- [ ] **Step 7: Run the self-check.** Run `cd server && npm run check`. Expected: `"ok":true`, every earlier check still passing, plus the five new ones.
- [ ] **Step 8: Apply the migration to the local database.** Run `cd server && npm run migrate`. Expected: `Ran 004_booking_rules.sql.`
- [ ] **Step 9: Commit** `server/migrations/004_booking_rules.sql server/src/booking.js server/src/data.js server/src/index.js server/src/selfcheck.js` with the subject `Refuse double bookings and visits outside opening hours`.

### Task 2: The window and the range endpoint

**Files:**
- Modify: `server/src/data.js` (`bootstrap`)
- Modify: `server/src/index.js` (new route)
- Test: `server/src/selfcheck.js`

**Interfaces:**
- Consumes: `KINDS.appointments`, `fromRow` and `inClinic`.
- Produces:
  - Bootstrap `appointments`: the window, plus per patient their latest `done` visit before the window and their earliest `booked`/`confirmed`/`arrived` visit after it. No duplicates.
  - `meta.window: { from: ms, to: ms }`.
  - `meta.pastVisits: { [patientId]: n }`: done visits not sent; only entries with n > 0.
  - `meta.remindersBefore: { sent, read, replied }`: reminders on visits starting before `window.from`, not `failed`. Read states are `read`, `confirmed` and `reschedule`; replied states are `confirmed` and `reschedule` (match `REMINDER_READ` and `REMINDER_REPLIED` in `src/core/select.js`).
  - `meta.firstVisitAt` and `meta.lastVisitAt`: ms or null.
  - `meta.appointmentCount`: int.
  - `GET /api/v1/appointments?from=<ms>&to=<ms>` and `GET /api/v1/appointments?patient=<uuid>` return `{ appointments: [...] }` in the demo's shape. Signed-in only. A range needs `0 < to - from ≤ 400 days`, else 400 with the range copy.
  - The patients list no longer carries `pastVisits`. It lives in `meta` only, so `changes()` never sends it.

- [ ] **Step 1: Write the failing checks** in `selfcheck.js`:
  - `'bootstrap sends only the window'`: insert two years of synthetic visits (one a day for one clinician, alternating `done` and `no_show`, with some reminders) for a new test patient by direct SQL. Bootstrap then has no visit outside the window except exactly one `done` before it and at most one open one after it for that patient. `meta.pastVisits[pid]` equals the SQL count of that patient's `done` visits minus those sent. `meta.appointmentCount` equals the SQL count. `firstVisitAt` and `lastVisitAt` match SQL `min` and `max`. `remindersBefore.sent` matches SQL.
  - `'older visits load by range and by patient'`: `?from&to` of 300 days returns the SQL rows of that range. `?patient=` returns all of that patient's rows. 401 without a cookie. 400 for 401 days. Clinic B's cookie gets none of clinic A's rows.
- [ ] **Step 2: Run them and watch them fail.** Run `cd server && npm run check`. Expected: `"ok":false` at `bootstrap sends only the window`.
- [ ] **Step 3: Implement** the bootstrap window and `meta`, and the route. Compute the window bounds in SQL in the clinic's time zone. Remove the `shortcut:` comment above `appointments` in `bootstrap`.
- [ ] **Step 4: Run the self-check.** Run `cd server && npm run check`. Expected: `"ok":true` with every check passing.
- [ ] **Step 5: Commit** `server/src/data.js server/src/index.js server/src/selfcheck.js` with the subject `Send a window of visits and load older ones on request`.

### Task 3: The loader, the patient page and the totals

**Files:**
- Modify: `src/core/api.js`, `src/core/store.js`, `src/core/select.js` (`templateUsage`)
- Modify: `src/pages/patient.js`, `src/pages/inbox.js` (contact card visit count), `src/pages/settings.js` (Data count, time-zone hint)

**Interfaces:**
- Consumes: Task 2's endpoint and `meta` fields.
- Produces:
  - `src/core/api.js`: `fetchAppointments(params)` → `GET /appointments?…` → `{ appointments }`.
  - `src/core/store.js`:
    - `loadAppointments(params): Promise<void>`, with `params` either `{ from, to }` (ms) or `{ patient }`. In the demo it resolves at once. In live mode it splits a range into chunks of 400 days or less. It skips what is already loaded and awaits `settled()` before fetching. It adopts all rows, then notifies subscribers once. It skips a row whose local copy differs from its saved snapshot. When it adopts a `done` row that wasn't in `state` before, it lowers `state.meta.pastVisits[pid]`, never below 0. On a failed fetch it rejects and does not mark the range as loaded.
    - `appointmentsLoaded(params): boolean` (synchronous; always true in the demo).
    - `initLive` resets the memory to `meta.window` and no patients.
  - `src/core/select.js`: `doneVisits(pid): number` = `(db().meta?.pastVisits?.[pid] || 0)` + loaded `done` visits.

- [ ] **Step 1: Write the failing browser check** `.runtime/pw/b3c-history.mjs`. Sign in on 5174 and open a patient who has a `done` visit more than 60 days back. Find one with a direct SQL query via `server/node_modules/pg` and `server/.env`, printing only the ids it uses. Assert:
  - the patient page lists that visit within 5 s;
  - the inbox card's visit count for that patient equals the SQL count of their `done` visits, both before and after their page loads the history;
  - after loading that patient and then a schedule range that overlaps their visits (call `loadAppointments` through the module URL the page loaded), `state.appointments` has no duplicate ids;
  - after a refused save (send a booking into a taken slot), `appointmentsLoaded({ patient })` is false and reopening the page loads the history again;
  - no console errors.
- [ ] **Step 2: Run it and watch it fail.** Run `node .runtime/pw/b3c-history.mjs`. Expected: the first assertion fails, because the old visit isn't shown.
- [ ] **Step 3: Implement** the api, store and select functions. On the patient page, in live mode, call `loadAppointments({ patient: id })` on open and show `Loading visits…` in the visit list until `appointmentsLoaded` is true. Reuse the page's existing empty-state style. On a failed load, show the load-failed toast. On the inbox card, use `doneVisits(p.id)`. In `templateUsage()`, live mode only: count reminders on visits starting at or after `meta.window.from`, and add `meta.remindersBefore` to the reminder template's row. In Settings › Data, live only, the appointment count shows `meta.appointmentCount`, and the time-zone field gets the hint line.
- [ ] **Step 4: Run it and watch it pass.** Run `node .runtime/pw/b3c-history.mjs`. Expected: every assertion true, no errors. Also run `npx vite build 2>&1 | tail -3` and `npx vite build --mode live 2>&1 | tail -3`. Expected: both end with `built in`. Then delete `dist/`.
- [ ] **Step 5: Commit** the six source files with the subject `Load a patient's full visit history in the live app`. Delete the `.runtime/pw` script.

### Task 4: Schedule, booking form, Reports and export

**Files:**
- Modify: `src/pages/schedule.js`, `src/ui/forms.js` (`newAppointment`, `renderSlots`), `src/pages/reports.js` (`compute`, `render`), `src/pages/settings.js` (appointments CSV export)

**Interfaces:**
- Consumes: `loadAppointments`, `appointmentsLoaded` (Task 3), and `meta.firstVisitAt` and `meta.lastVisitAt` (Task 2).
- Produces: nothing new for later tasks.

- [ ] **Step 1: Write the failing browser check** `.runtime/pw/b3c-screens.mjs`, signed in on 5174. Create a test visit 120 days ahead through the app's own `saveAppointment` (module URL), and delete it at the end. Assert:
  - the schedule's day view 80 days back lists the SQL count of that day's visits;
  - the booking form, on the day 120 days ahead with that clinician, shows the test visit's slot as taken;
  - the 4-week and 12-week Reports show booked, seen and missed for the current period equal to SQL counts over the same bounds;
  - the appointments CSV export has SQL `count(*)` rows;
  - no console errors.
- [ ] **Step 2: Run it and watch it fail.** Run `node .runtime/pw/b3c-screens.mjs`. Expected: the schedule assertion fails (0 visits shown 80 days back).
- [ ] **Step 3: Implement**, live mode only:
  - Schedule: on each render, call `loadAppointments` for the shown day or week. It returns at once when loaded.
  - Booking form: when the chosen day isn't loaded, show `Checking free times…` in the slot area, await the load, then `renderSlots()`.
  - Reports: before `compute()`, await `loadAppointments({ from: prevStart, to: now })`. `hasPrev` uses `meta.firstVisitAt`.
  - Export: await `loadAppointments({ from: firstVisitAt, to: lastVisitAt + 1 })`.
  - Each failed load shows the load-failed toast and keeps what the screen has.
- [ ] **Step 4: Run it and watch it pass.** Run `node .runtime/pw/b3c-screens.mjs`. Expected: all assertions true. Also run both builds as in Task 3 and delete `dist/`.
- [ ] **Step 5: Commit** the four files with the subject `Load older visits for the schedule, booking form, Reports and export`. Delete the script.
