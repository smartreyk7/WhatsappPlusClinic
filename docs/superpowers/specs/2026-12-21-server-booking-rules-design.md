# Server booking rules and a data window (B3c): design

Date: 2026-12-21 · Plan task: B3c in `clinicDev.md` · Builds on: ADR-001 §5, B3, B3b

## Why

The live app will soon be shared by several staff. The server already checks who is signed in,
roles, field types and database rules. It does not check the screens' own booking rules, so
anything that talks to the API directly (or two staff booking the same second) can double-book
a clinician or book a closed day. On top of that, bootstrap sends every appointment ever, so
sign-in gets slower each year the clinic uses the app. Today the local clinic holds 6,191 visits
covering about 3.5 months, which is roughly 20,000 a year.

## What the owner decided

- Approach A, "full history loading" (2026-12-21): bootstrap sends a window of dates, and
  older visits are fetched when a screen needs them, so every screen stays correct for years.
- The owner handed the rest of the how to the builder. Those calls are marked *Builder's call*.

## Goals

1. The server refuses a double booking, however it arrives: through the app, straight to
   the API, or two people at the same moment.
2. The server refuses a new or moved visit outside the clinic's opening hours, on a day the
   clinician doesn't work, or over the lunch break.
3. Bootstrap no longer grows with years of visits.
4. Every screen that looks back or ahead still shows the right thing: the patient's visit
   history, "Last visit" and "Next visit" in the Patients list, the visit count on the inbox
   contact card, Reports, the Today visits trend, template usage on Campaigns and the
   broadcast picker, free times in the booking form, the schedule on any date, and the
   appointments CSV export.
5. The demo (port 5173, browser only) behaves exactly as before.

## Non-goals

- Consent and the 24-hour window. They are sending rules, and sending is off in the live app
  until B5. They move to B5 (*Builder's call*: the plan listed them here, but there is no live
  sending path to guard yet).
- Showing times in the clinic's time zone in the browser (H4, decision D4).
- Server-side reminder or broadcast scheduling (B8).
- Changing how the demo works.

## Anti-goals

- A screen silently showing too few visits because they weren't loaded.
- Two sets of Reports sums (one in the browser, one on the server) that can drift apart.
- Refusing changes to old visits because they no longer fit today's hours. Hours change, and
  the visit history must stay editable (status, notes, check-in).

## Approaches considered

| | A, full history loading (picked) | B, window plus last visit |
|---|---|---|
| Bootstrap | −60/+90 days, plus each patient's last finished visit and next open visit outside it | The same |
| Older visits | Fetched for the patient page, the schedule, Reports and the export | Never fetched; the patient page shows only recent history |
| Correct for years | Yes | No: history and Reports go wrong past 30 days |

C, keeping every appointment in bootstrap, was dropped: it fails goal 3.

## Design

### 1. Double booking: a database guard

A new migration `004_booking_rules.sql`:

- enables `btree_gist` (a "trusted" extension since PostgreSQL 13, so the database owner can
  create it without superuser rights; the plan's first step checks this on the local
  cluster);
- adds an exclusion constraint on `appointments`: the same `clinic_id` and `clinician_id`,
  with an overlapping `tstzrange(start_at, start_at + dur_mins minutes, '[)')`, is refused
  unless the status is `cancelled` or `no_show`.

The constraint covers new bookings, moved visits and a cancelled visit brought back into a
slot that is now taken, including two requests in the same instant. Postgres reports a
refused overlap as error `23P01`. The `/sync` error handler maps it to **409** with "That time
was just taken. Pick another one." The browser already reloads bootstrap and shows a toast on a
refused save.

The local data has no overlaps today (checked on 2026-12-21), so the migration applies cleanly.
If a clinic's data ever had overlaps, the migration would fail with Postgres's own message,
and nothing would change.

### 2. Opening hours: checked in `/sync`

`/sync` checks every appointment that is created, or whose `start`, `dur` or `clinicianId`
changes, against these rules, in the clinic's `timezone`. They are the rules `hoursFor()` uses
in `src/core/select.js`:

- the clinic is open that weekday (`clinic.hours[dow]`, not `closed`);
- the clinician works that weekday (`clinicians.days`);
- the visit starts at or after opening time and ends at or before closing time;
- when the day runs from before 12:30 to after 13:30, the visit doesn't overlap 12:30–13:30.

A **new** visit also may not start more than one slot length (`clinics.slot_mins`) before the
current time. The form only offers future times; the one-slot grace absorbs clock drift. The
rule does not apply to moves, so undoing a move (which puts back the old, maybe past, start)
and resizing an earlier visit still work. The schedule already stops a drag into the past
(*Builder's call*). Undoing a move is refused only if the hours changed in between, which is
rare and shows the normal refusal toast.

A refusal is a 400 `Refused` naming the rule, in clinic time, for example "The clinic is
closed on Sundays." or "The clinic closes at 18:00 (clinic time)." or "Dr Rao doesn't work on
Saturdays." The words "clinic time" make a wrong time-zone setting easy to spot. Changes that only touch status, check-in times, reminders
or other fields are never checked against hours (anti-goal 3).

*Builder's call*: the check runs in SQL or JS inside the same `inClinic` transaction as the
write, using the clinic row already loaded there.

**Time zone.** The server uses the clinic's time zone; the browser uses its own. They agree
when staff are in the clinic's zone, which is the normal case. Aligning the browser is H4.
The local test clinic is set to `America/Los_Angeles`, but its visits were made on India time.
So the build sets the **local** clinic's timezone to `Asia/Kolkata` (test data only; a
one-line `UPDATE`, written in the plan). Without that, every normal booking on this computer
would be refused. A real clinic sets its own zone in Settings when it is set up. Until H4, the
Settings time-zone field in live mode gets a hint line: "Bookings are checked against opening
hours in this time zone." (*Builder's call*.)

### 3. The data window

`bootstrap` returns:

- appointments with `start_at` from the start of the day 60 days ago to the end of the day
  90 days ahead, in the clinic's time zone. It is 60, not the plan's 30, because the Today
  visits trend compares the last 30 days with the 30 before (*Builder's call*);
- plus, for each patient, their **latest `done` visit** before the window and their
  **earliest open visit** (`booked`, `confirmed`, `arrived`) after it, if any. `lastVisit()`
  and `nextVisit()` then work unchanged;
- in `meta.pastVisits` (`{patientId: n}`, kept out of the patient records so the browser
  never saves it back): the number of each patient's `done` visits that are **not** in the
  browser. The inbox card shows `pastVisits + (done visits loaded)`. When `loadAppointments`
  adopts a `done` visit that wasn't in the browser before, it lowers that patient's
  count by one, so the total never counts a visit twice. In the demo the field is
  absent and counts as 0;
- in `meta.remindersBefore`: `{sent, read, replied}` for reminders on visits that start
  before the window, using the same states as `templateMessages()`. In live mode
  `templateUsage()` counts reminders only on visits starting inside the window, plus these
  totals. All-time usage on Campaigns and the broadcast picker is then exact, however many
  older visits load later;
- in `meta`: `window: {from, to}` (ms), `firstVisitAt` and `lastVisitAt` (ms or null; the export
  pages between them; Reports uses it to decide
  whether a previous period exists) and `appointmentCount` (Settings › Data shows it).

### 4. Loading more: one range endpoint

`GET /api/v1/appointments?from=&to=` and `GET /api/v1/appointments?patient=<id>` return
appointments in the demo's shape, signed-in only, row-level security as everywhere else. A
range is limited to 400 days per request; the export pages through it (*Builder's call*).

In the browser, `store.js` gets `loadAppointments(params)`. It:

1. waits for `settled()`, so a pending save isn't raced (the B3b I3 lesson);
2. fetches;
3. adopts each row into `state.appointments` and the saved snapshot, so `changes()` doesn't
   send it back as new. A row with an unsaved local change is skipped;
4. remembers which ranges and patients are loaded, so nothing is fetched twice in a session.

Who calls it, in live mode only:

| Screen | Loads |
|---|---|
| Patient page | `?patient=<id>` on open; a small "Loading visits…" line until it arrives |
| Schedule | the shown day or week when it falls outside the loaded ranges |
| Reports | `from` = start of the comparison period, `to` = now, before `compute()` |
| Settings › Export appointments | all visits, paged, before building the CSV |
| Booking form (new and reschedule) | the chosen day, when it is outside the loaded ranges, before free times show ("Checking free times…"); the server's 409 stays the backstop |

A failed load shows a toast: "Couldn't load older visits. Try again." The screen keeps what it
has.

### 5. Reports

*Builder's call*: Reports keep their one set of sums in `src/pages/reports.js`. In live mode
the page first loads the visits for its period (table above), then runs the same `compute()`.
`hasPrev` uses `meta.firstVisitAt` instead of the earliest loaded visit. This meets "Reports
match the demo's numbers" by construction, and avoids a second copy of about 150 lines of sums
(anti-goal 2). It replaces the ADR's `GET /reports`; the ADR §5 row is updated to say so.

The cost: a 12-week report loads about 24 weeks of visits, around 10,000 rows (well under
1 MB gzipped). If that ever proves slow, server-side sums become a later task.

## How it is checked

- **Server self-check** (`server/src/selfcheck.js`), new checks:
  - a double booking sent straight to `/sync` is refused with 409;
  - two bookings of the same slot sent at once: one succeeds, one gets 409;
  - bringing back a cancelled visit into a taken slot is refused;
  - closed day, clinician's day off, before opening, after closing and over lunch are each
    refused with their message;
  - a status change on an old visit outside today's hours is accepted;
  - bootstrap with two synthetic years of visits sends only the window plus one last and one
    next visit per patient, and `pastVisits` is right;
  - the range endpoint needs sign-in, keeps clinics apart, and refuses a range over 400 days.
- **Playwright** (live app, two checks):
  - a patient's visit from more than 60 days ago (the oldest local visits are about 90 days
    back) shows on their page, and the inbox card's visit count matches a SQL count;
  - the schedule 80 days back shows its visits, and the booking form on a day 120 days ahead
    shows a clinician's taken slot as taken;
  - Reports (4 and 12 weeks) show the same booked, seen and missed numbers as a SQL count
    over the same period.
- The usual gate: both builds, the demo QA run (no new failures), `verify-headless` on the
  touched pages at three widths and dark.

## Left to the builder

- Where the hours check lives (SQL or JS), and how loaded ranges are remembered.
- The exact wording of each refusal, in the style of the existing ones.
- Whether the patient page's loading line reuses an existing empty-state style (it should).
