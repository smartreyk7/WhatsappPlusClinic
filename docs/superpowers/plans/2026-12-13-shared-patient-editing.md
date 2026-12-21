# Shared Patient Editing (B3b) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two staff never overwrite each other's patient changes, and the Edit patient form shows who is editing, with take-over after 5 idle minutes.

**Architecture:** The live app's save (`POST /api/v1/sync`) learns a `patch` list that carries only changed fields, applied with `UPDATE … SET <given columns>`. A server-held edit lock per patient (`edit_locks` table, three endpoints) guards the Edit patient form; the server refuses detail-field patches from anyone but the lock holder. The form takes the lock on open, beats every 30 s and lets go on close.

**Tech Stack:** Node 24, Fastify 5, PostgreSQL 16 (`pg`), plain ES modules front end with Vite 6. Server tests: `cd server && npm run check` (assert-based `src/selfcheck.js`). Browser flows: one-off Playwright scripts in `.runtime/pw/` (deleted after). Demo regression: `.claude/skills/clinicqa/scripts/run-qa.sh --changed`.

**Spec:** `docs/superpowers/specs/2026-12-13-shared-patient-editing-design.md`

## Global Constraints

- Live mode only (`LIVE` from `src/config.js`); demo mode (port 5173, public site) behaves exactly as before and its QA (238 tests) still passes.
- No new packages; no edits to root `package.json`.
- Take-over after **5 minutes** without typing or clicking (`IDLE_TAKEOVER_SECS = 300`); lock dead after **90 s** without a heartbeat (`GONE_SECS = 90`); heartbeat every **30 s** (`BEAT_MS = 30_000`).
- Detail fields (lock-guarded): `first, last, sex, dob, phone, email, language, city, clinicianId, allergies`.
- Messages, exact copy: blocked banner `"{name} is editing this patient"` with `"since {time} · last active {rel}"`; taken-over banner `"{name} took over editing at {time}. Your changes here were not saved. They stay on screen so you can pass them on."`; server refusal `"{name} is editing this patient now."`
- Owner's rules: never commit, push or deploy unasked (no commit steps below; the last task asks); never commit `scripts/`, `.claude/`, `.runtime/`, lockfiles.

## Review Focus

1. **Two people press Take over at the same moment:** exactly one gets the lock, the other sees the blocked banner (pinned in Task 2, test "take-over is atomic").
2. **The same person has the form open in two tabs:** both are allowed (the lock is theirs); saves are field-level (pinned in Task 2, "my own lock again").
3. **The session runs out while the form is open:** the heartbeat gets 401; the form says "You were signed out. Your changes here were not saved." and keeps the typed values; no reload (Task 3, step 4).
4. **The server is down during an edit:** a failed heartbeat (no status) changes nothing; the next one retries; the save path already warns (Task 3, step 4).
5. **A patch reaches a record someone removed:** refused with 409 "That record was removed by someone else.", nothing saved (Task 1, test "patch on a removed record").

---

### Task 1: Field-level saves, and UUIDs for new patients

**Files:**
- Modify: `src/core/api.js` (`changes`)
- Modify: `server/src/data.js` (`applyChanges`, new `patchRows`)
- Modify: `src/core/ops.js:670-680` (`savePatient` new-id branch)
- Test: `server/src/selfcheck.js`

**Interfaces:**
- Produces: `changes(prev, next, s)` returns `{ upsert, patch, remove, settings }` or `null`. `upsert[kind]` = whole new records (and every changed `team` record, which `saveTeam` needs whole); `patch[kind]` = `{ id, ...changed top-level fields }`, where a changed array of child records (`notes`, `messages`) holds only its new or changed items.
- Produces (server): `applyChanges(db, session, body)` accepts `body.patch`; exported `DETAIL_FIELDS` (Set of the detail field names above) for Task 2.

- [ ] **Step 1: Write the failing tests** in `selfcheck.js`

Extend `'the screens send only what changed'`: after the existing changes, `s.patients[0].first = 'Ann'; s.patients[0].notes = [{ id: 'n1', text: 'x' }]` with `prev` taken when `notes` was `[]`, and assert
`changes(prev, snapshot(s), s).patch.patients[0]` deep-equals `{ id: 'p1', first: 'Ann', notes: [{ id: 'n1', text: 'x' }] }` and that a brand-new `{ id: 'p3', first: 'C' }` lands in `upsert.patients` whole.

New check `'two people changing one patient keep both changes'`: `A.sync({ patch: { patients: [{ id: p.id, city: 'Salem' }] } })` and `M.sync({ patch: { patients: [{ id: p.id, email: 'new@example.com' }] } })` → both 200; bootstrap shows `city === 'Salem'` and `email === 'new@example.com'`.

New check `'patch on a removed record'`: patch an appointment id that `A` removed first → status 409, body message `'That record was removed by someone else.'`.

- [ ] **Step 2: Run** `cd server && npm run -s check` — Expected: `ok:false`, the new checks fail.

- [ ] **Step 3: Implement**
  - `changes`: for an id present in `prev[k]` and changed, `JSON.parse(prev[k].get(id))` and keep top-level keys whose `JSON.stringify` differs; for array-of-records keys (`notes`, `messages`), keep only items whose id is new or whose JSON differs. Records of `team` always go to `upsert` whole.
  - `patchRows(db, spec, clinicId, rows)` in `data.js`: per row, the spec fields whose top-level key is present (for `reminder`, both reminder columns), `UPDATE <table> SET … WHERE id = $1`; `rowCount === 0` → `throw new Refused(409, 'That record was removed by someone else.')`; child items are upserted with the existing `upsert(..., parent)`; a patched `consent` writes a consent event as upserts do.
  - In `applyChanges`: validate `patch` like `upsert` (known kinds, list of records with string ids, Admin-only kinds checked); apply patches after upserts, in `ORDER`.
  - `savePatient`: `const nid = LIVE ? uid('p') : <existing slug logic>`.

- [ ] **Step 4: Run** `cd server && npm run -s check` — Expected: `"ok":true`, all checks listed.

---

### Task 2: The edit lock on the server

**Files:**
- Create: `server/migrations/003_edit_locks.sql`
- Create: `server/src/locks.js`
- Modify: `server/src/index.js` (register routes), `server/src/data.js` (guard detail patches)
- Test: `server/src/selfcheck.js`

**Interfaces:**
- Consumes: `DETAIL_FIELDS`, `Refused` from `data.js`; `requireSession` result (`signedIn`) from `auth.js`.
- Produces: `lockRoutes(api, pool, signedIn)` adding:
  - `POST /api/v1/patients/:id/lock` body `{ takeover?: boolean }` → `200 { held: true, patient }` (patient in the screens' shape, notes included) | `409 { by: { id, name }, since, idleSecs, canTakeOver }`
  - `POST /api/v1/patients/:id/lock/beat` body `{ active: boolean }` → `200 { held: true }` | `409 { takenBy: { name }, at }`
  - `DELETE /api/v1/patients/:id/lock` → `200 { ok: true }`
- Produces: `assertLocks(db, userId, patientPatches)` throwing `Refused(409, '{name} is editing this patient now.')` when a patch touches a detail field and another person holds a live lock.

- [ ] **Step 1: Write the failing tests** in `selfcheck.js` (helpers `lock(as, id, takeover)`, `beat(as, id, active)`):
  - `'the edit lock'`: `A` locks `p` → 200, `held`, `patient.id === p.id`; `A` locks again → 200 (**my own lock again**); `M` locks → 409 with `by.name === admin.name`, `canTakeOver === false`; `M.sync({ patch: { patients: [{ id: p.id, first: 'X' }] } })` → 409 message `` `${admin.name} is editing this patient now.` ``; `M` patches `tags` → 200.
  - `'take-over after 5 idle minutes'`: set `active_at = now() - interval '6 minutes'` → `M` lock → 409 `canTakeOver === true`; `M` lock with `takeover: true` → 200; `A` beat → 409 `takenBy.name === member.name`; `A` patch `first` → 409; `M` patch `first` → 200.
  - `'take-over is atomic'`: with the lock idle again, `Promise.all` of two take-overs (`A` and a third signed-in user) → exactly one 200.
  - `'a closed tab frees the lock'`: set `seen_at = now() - interval '2 minutes'` → other user locks without `takeover` → 200.
  - `'letting go'`: holder `DELETE` → 200; other user locks → 200.

- [ ] **Step 2: Run** `cd server && npm run -s check` — Expected: the new checks fail (404 on the lock routes).

- [ ] **Step 3: Implement**
  - Migration: `edit_locks (clinic_id uuid not null references clinics on delete cascade, patient_id uuid primary key references patients on delete cascade, user_id uuid not null references users on delete cascade, opened_at, active_at, seen_at timestamptz not null default now())`, row-level security with the `clinic_only` policy like `001_init.sql`.
  - Taking the lock is one statement so racing take-overs can't both win: `INSERT … ON CONFLICT (patient_id) DO UPDATE SET user_id = EXCLUDED.user_id, opened_at = now(), active_at = now(), seen_at = now() WHERE edit_locks.user_id = $me OR edit_locks.seen_at < now() - GONE OR ($takeover AND edit_locks.active_at < now() - IDLE) RETURNING user_id`; no row returned → read the holder (name joined from `users`) and answer 409.
  - Beat: `UPDATE … SET seen_at = now(), active_at = CASE WHEN $active THEN now() ELSE active_at END WHERE patient_id = $1 AND user_id = $me`; 0 rows → 409 with the current holder as `takenBy` and their `opened_at` as `at`.
  - `assertLocks` runs in `applyChanges` before patches, only for `patch.patients` rows with a key in `DETAIL_FIELDS`; a lock with `seen_at` older than `GONE_SECS` doesn't count.
  - The lock route's `patient` comes from the same field list as bootstrap (reuse `fromRow`/`KINDS.patients`, notes included).

- [ ] **Step 4: Run** `cd server && npm run -s check` — Expected: `"ok":true`.

---

### Task 3: The lock in the Edit patient form

**Files:**
- Create: `src/ui/edit-lock.js`
- Modify: `src/core/api.js` (three calls), `src/core/store.js` (`adoptRecord`), `src/ui/forms.js:271-340` (`newPatient`), `src/styles/components.css` (banner)
- Test: `.runtime/pw/b3b.mjs` (one-off, deleted after)

**Interfaces:**
- Consumes: Task 2 endpoints.
- Produces: in `api.js` `lockPatient(id, takeover = false)`, `beatPatient(id, active)`, `unlockPatient(id)` (with `keepalive`), each resolving to the JSON body and rejecting with `{ status, body }` on non-2xx (`call` attaches `body`).
- Produces: in `store.js` `adoptRecord(kind, rec)`: replaces the record in state and in the saved snapshot (so it isn't sent back), then notifies subscribers.
- Produces: in `edit-lock.js` `holdPatientLock(m, patientId, { onLost })`: starts the 30 s beat, marks activity on `input`/`click` inside `m.el`, calls `onLost(info)` on a 409 (`info = { takenBy, at }`) or a 401 (`info = { signedOut: true }`), and returns `release()` (stops the beat and calls `unlockPatient`; also run on `pagehide`). `lockBanner(info)` returns the banner HTML for the blocked and taken-over states.

- [ ] **Step 1: Write the failing browser check** `.runtime/pw/b3b.mjs`: two browser contexts sign in as Maya and Tom (passwords from `.runtime/test-logins.txt`), both open `#/patients/<same id>`.
  - Maya opens Edit patient. Tom opens it: assert the banner text contains `'Maya Fernandes is editing this patient'` and the Save button is disabled.
  - Set Maya's lock idle (`UPDATE edit_locks SET active_at = now() - interval '6 minutes'` through a `pg` call with `server/.env`'s `DATABASE_URL`), Tom reopens: `Take over` button present; click it; Tom's Save is enabled.
  - Trigger Maya's beat (`page.clock` or call the beat directly): her banner contains `'Tom Becker took over editing at'` and her typed city value is still in the field.
  - Tom changes city and saves; Maya (fresh reload) sees the new city.
  - Tom adds a new patient through New › Patient; after a reload the patient is still listed and its id is a UUID (Task 1's fix, seen end to end).
  - Print one JSON line; collect `pageerror` and console errors other than expected 401/409.

- [ ] **Step 2: Run** `node .runtime/pw/b3b.mjs` — Expected: fails (no banner).

- [ ] **Step 3: Implement**
  - `newPatient(editId)`: in `LIVE` with `editId`, `await lockPatient(editId)` before building the form. On 200: `adoptRecord('patients', r.patient)`, open the form as today, `const release = holdPatientLock(m, editId, { onLost })`, call `release` from `onClose`. On 409: open the same form read-only (`fieldset disabled` around the grid), banner on top, footer `Close` plus `Take over` when `canTakeOver` (click → `lockPatient(editId, true)`, then reopen editable).
  - `onLost`: put the banner on top, disable the fields and Save, keep the values.
  - Demo mode and new patients: unchanged path, no requests.

- [ ] **Step 4: Run** `node .runtime/pw/b3b.mjs` — Expected: every assertion true, `errors: []`. Also check by hand in the script: Tom's session cookie cleared → his next beat → banner `'You were signed out. Your changes here were not saved.'`.

- [ ] **Step 5: Look at it:** screenshot the blocked and taken-over dialogs at 1528, 1000 (dark) and 390 px; open them; nothing cut off or overflowing.

---

### Task 4: Regression, review and record

**Files:**
- Modify: `clinicDev.md` (B3b `[x]` with a Done line, new B3c task, progress log, Last updated), `docs/adr-001-backend.md` (§5 "Built first" paragraph: add `patch` and the edit lock)

- [ ] **Step 1:** `bash .claude/skills/clinicqa/scripts/run-qa.sh --changed` (background, no source edits while it runs) — Expected: `Failed 0`.
- [ ] **Step 2:** `npx vite build` then delete `dist/`; `bash .claude/skills/clinicdev/scripts/verify-headless.sh` — Expected: build OK, `Console: no errors`; then `cleanup-headless.sh`.
- [ ] **Step 3:** run the `ponytail:ponytail-review` skill on the diff; fix real findings; re-run `npm run -s check`.
- [ ] **Step 4:** record in `clinicDev.md`: B3b done; add **B3c** "Server-side booking rules and a data window" (Why/Do/Done when from the spec's non-goals); log line with every file touched; `graphify update .`.
- [ ] **Step 5:** delete `.runtime/pw/*.mjs` and screenshots; report to the owner and ask before any commit.
