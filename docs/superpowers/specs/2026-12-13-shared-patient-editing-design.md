# Shared patient editing (B3b): design

Date: 2026-12-13 · Plan task: B3b in `clinicDev.md` · Builds on: ADR-001, B3, B4

## Why

Several staff use the live app at the same time. Today a change sends the whole patient
record, so two people working on one patient can silently overwrite each other (found in the
B3/B4 review). The owner wants staff to **know before they start typing** that someone else is
editing a patient, and to be able to take over from someone who left it open.

## What the owner decided

- A patient being edited shows who is editing it.
- After 5 minutes, someone else may close the other person's editing and carry on.
- "Editing" means the **Edit patient form** only (option A). Reading a patient's page never
  blocks anyone. One-click changes (consent, tags, notes, notes from the inbox, bulk tags)
  are never blocked.
- The owner handed the rest of the how to the builder; those calls are marked *Builder's call*.

## Goals

1. Two people never overwrite each other's changes to a patient, whatever screen they use.
2. Opening Edit patient while someone else has it open says who and since when.
3. A stale edit (owner idle 5 minutes, or their browser gone) can be taken over.
4. Someone who was taken over is told plainly that their typing wasn't saved.
5. Adding a new patient works in the live app (bug: the id is a name slug, the database
   needs a UUID).

## Non-goals

- Live banners on screens already open (that comes with B9, live updates).
- Locks on anything but the Edit patient form: appointments, conversations, templates and
  settings keep "last save wins" for now, but with field-level saves (below) so only the
  same field can collide.
- Server-side copies of the screens' rules (double booking, opening hours, 24-hour window)
  and the 30/90-day data window: split out to a new task **B3c** (*Builder's call*: keeps this
  piece small and testable; B3c follows straight after).

## Anti-goals (would be a failure even if it works)

- A front desk blocked from adding a tag or note because a clinician is reading a chart.
- Someone losing typing with no message, or a "saved" look on a refused save.
- A lock that never goes away because a laptop was closed.

## Approaches considered

| Approach | Trade-off | Picked? |
|---|---|---|
| **Server-held edit lock plus field-level saves** | Says who is editing before anyone types; the server enforces it; a little new API | **Yes**: the only one that matches the request |
| Warn on save (version number, no lock) | Simplest; but you find out after typing, the opposite of what was asked | No |
| Live banners first (build B9, then locks) | Every open screen shows it instantly; much bigger job first | No, B9 can add the live banner later |

## Design

### 1. Field-level saves (all records)

- The client's change finder (`src/core/api.js` `changes`) sends, for a record the server
  already has, **only the top-level fields that changed** plus `id`; for a new record, the
  whole record. Arrays inside a record (patient `notes`, conversation `messages`) send only
  the new or changed items.
- Wire format: `{ upsert: {kind: [full new records]}, patch: {kind: [{id, ...changed fields}]},
  remove, settings }`.
- The server inserts `upsert` rows and runs `UPDATE … SET <only the given columns>` for
  `patch` rows (an UPDATE that finds no row is an error: the record was removed).
- Settings stay whole objects (Admin only, rare). *Builder's call.*

### 2. The edit lock

- Table `edit_locks (clinic_id, patient_id primary key, user_id, opened_at, active_at,
  seen_at)`, with row-level security like every clinic table.
  - `active_at`: the last time the holder typed or clicked in the form.
  - `seen_at`: the last heartbeat from the holder's browser.
- Endpoints (signed in, any role):
  - `POST /api/v1/patients/:id/lock` with `{ takeover: false|true }` →
    `200 {held: true, patient}` or `409 {by: {id, name}, since, idleSecs, canTakeOver}`.
    `patient` is the record as the server holds it now; the client puts it in its state
    before showing the form, so the form never starts from stale values (other screens only
    refresh with B9). *Builder's call.*
  - `POST /api/v1/patients/:id/lock/beat` with `{ active: true|false }` → `200`, or `409
    {takenBy: {name}, at}` when the lock now belongs to someone else.
  - `DELETE /api/v1/patients/:id/lock` → `200` (only the holder's own lock).
- Rules, on the server:
  - Free, or held by me: I get it.
  - Held by someone whose browser is gone (`seen_at` older than 90 s): I get it silently.
  - Held by someone idle for 5 minutes (`active_at` older than 5 min): `canTakeOver: true`;
    with `takeover: true` I get it, and they are told on their next heartbeat.
  - Otherwise: refused with who and since when.
  - *Builder's call:* the 5 minutes count from the **last typing or click**, not from opening,
    so someone actively typing for 6 minutes isn't cut off. The owner said "opened more than
    5 minutes"; this is stricter in their favour and easy to change (one constant).
- **The server enforces it:** a `patch` to a patient that changes a **detail field** (first,
  last, sex, dob, phone, email, language, city, clinicianId, allergies) is refused with "Tom
  Becker is editing this patient now" when someone else holds the lock. Only the Edit form
  changes those fields, so no marker is needed. Consent and tags (which the form can also
  change) and notes never need the lock: they can't overwrite anything now that saves are
  field-level. *Builder's call.*

### 3. What people see

```
Tom opens Edit patient while Maya has it:

  ┌ Edit patient ─────────────────────────────────────┐
  │ 🔒 Maya Fernandes is editing this patient          │
  │    since 10:42 · last active 1 min ago             │
  │    You can take over after 5 minutes of no         │
  │    activity.                         [ Close ]     │
  │ (form fields shown read-only)                      │
  └────────────────────────────────────────────────────┘

After Maya has been idle 5 minutes, the button reads  [ Take over ]

Maya, after Tom takes over:

  ┌ Edit patient ─────────────────────────────────────┐
  │ ⚠ Tom Becker took over editing at 10:50.           │
  │   Your changes here were not saved. They stay on   │
  │   screen so you can pass them on.    [ Close ]     │
  │ (her typed values shown read-only)                 │
  └────────────────────────────────────────────────────┘
```

- The lock is taken when the form opens (live mode only), renewed every 30 s while it is
  open (`active` = typed or clicked since the last beat), and released on Save, Cancel,
  closing the dialog, signing out and closing the tab (`keepalive` request).
- New patients need no lock.
- Demo mode is unchanged: no locks, no requests.

### 4. Bug fix: new patients in the live app

`savePatient` builds new ids from the name (`jane-doe`). In live mode it must use `uid()`
(a UUID), like every other record. Demo mode keeps the readable ids.

## Constraints

- Live mode only; the demo (5173 and the public site) must pass its 238 QA tests unchanged.
- Smallest change that does the job (ponytail); no new packages.
- Everything the server decides is tested in `npm run check`; the two-person flow is checked
  in two Playwright browsers (Maya and Tom).

## Done when

- Two browsers change different fields of one patient at the same time; both changes stay.
- Tom opening Edit patient while Maya has it sees her name and time, and can't save.
- After Maya is idle 5 minutes, Tom can take over; Maya's screen says so and her save is refused.
- A closed tab frees the lock within 90 seconds.
- A new patient can be added in the live app.
- Demo QA still passes.

## Left to the builder

Exact wording of messages, where the banner sits in the dialog, and how the heartbeat timer
is wired into the dialog's close paths.
