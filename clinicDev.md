# WhatsappPlus Clinic: development plan

This file is the source of truth for building the app: what it is, where it stands, how it is
built, how every change is made and checked, and what comes next. The `/clinicdev` command
reads it before each task and writes progress back into it, so keep it current.

Last updated 2026-12-21, after B3c (server booking rules and a data window, on the local `b3c` branch; B4b next).

## Contents

1. [How to use this plan](#1-how-to-use-this-plan)
2. [What we are building](#2-what-we-are-building)
3. [Where it stands](#3-where-it-stands)
4. [How the app is built](#4-how-the-app-is-built)
5. [Conventions and known traps](#5-conventions-and-known-traps)
6. [Design system](#6-design-system)
7. [How a task is done](#7-how-a-task-is-done)
8. [Quality gate](#8-quality-gate)
9. [Git, the public demo and local-only files](#9-git-the-public-demo-and-local-only-files)
10. [Roadmap](#10-roadmap)
11. [Open decisions](#11-open-decisions)
12. [Progress log](#12-progress-log)

## 1. How to use this plan

| Command | What happens |
|---|---|
| `/clinicdev` or `/clinicdev next` | Takes the next ready task from the roadmap, builds it, checks it, records it, reports. |
| `/clinicdev status` | Shows progress per phase, the next task and what waits on a decision. Changes nothing. |
| `/clinicdev H3` | Works on that task. |
| `/clinicdev phase 1` or `/clinicdev next 3` | Works through several tasks in order, checking each, stopping at the first decision or failure. |
| `/clinicdev compare <module>` | Compares a module with the reference demo and builds what is missing (section 7). |
| `/clinicdev <anything else>` | A new request: it is placed in the roadmap (an existing task or a new one), then built. |
| `/clinicdev ship` | Commits, pushes and redeploys the public demo (section 9). Only this, or the owner saying so, ships. |

`.claude/skills/clinicdev/scripts/plan-status.mjs` prints the same status from the command line.

Task lines follow one format so the status script can read them:

```
- [ ] **H3** Short title · M
  - Why: what is wrong or missing, and who it hurts.
  - Do: the change, naming files where known.
  - Done when: what can be checked in the running app.
  - Needs: D4            (only when a decision must come first)
```

Marks: `[ ]` open, `[~]` in progress, `[x]` done, `[-]` dropped (with a reason). Sizes: S is under
two hours, M about half a day, L a day or more. New tasks take the next free number in their
phase. Decisions in section 11 use the same marks: `[ ]` open, `[x]` decided. `Needs:` can name
decisions (D4) and other tasks (B1); a task is ready once all of them are decided or done.

## 2. What we are building

**WhatsappPlus+** is a clinic CRM where the front desk runs the day around WhatsApp: the inbox,
patients, the schedule, reminders, broadcasts, reports and settings, in one place.

- **Who uses it.** Front-desk staff live in Today, Inbox and Schedule all day. The practice
  manager (an admin) owns Settings, Campaigns and Reports. Clinicians look at their own day and
  their patients.
- **What it is today.** A front-end demo. Everything runs in the browser on generated data for
  "Riverbend Family Practice": 480 patients, about 6,300 visits (roughly twelve weeks back and
  several ahead), five clinicians, conversations and nine message templates, saved in
  localStorage. The clock starts at 10:30 each day, and demo patients write in every minute or
  two.
- **The goal.** First, a demo that behaves like the real product end to end: every button does
  what it says against the data. Then a production service on the WhatsApp Cloud API (phases 4
  and 5).
- **Principles.**
  1. Real behaviour, not mockups. If something needs a server, the screen says so.
  2. WhatsApp rules are respected: consent, the 24-hour reply window, approved templates outside
     it, and opt-out.
  3. Clinical details stay out of WhatsApp.
  4. Daily front-desk jobs take the fewest clicks.
  5. One design system (section 6).
- **Reference.** The licensed Tend demo, <https://demo.codeandchill.store/tend/> ("© 2026 Hasib
  (OVERSHOOT)"), sets a feature and quality bar only. Never copy its code, CSS, assets or look.
  All seven modules have been compared with it and match or exceed it (phase 0).
- **Where it lives.**
  - Repo: <https://github.com/smartreyk7/WhatsappPlusClinic> (`main`).
  - Public demo: <https://smartreyk7.github.io/WhatsappPlusClinic/> (the `gh-pages` branch).

## 3. Where it stands

| Module | Route | What it does today | Built in |
|---|---|---|---|
| Shell | all | Sidebar with unread badge and WhatsApp status; top bar with Ctrl/⌘K search (pages, actions, patients, chats), the demo clock and clinic-day progress, waiting count, theme toggle, notifications (latest 12, mark all read) and a New menu. User menu to switch staff in the demo. New messages are announced to screen readers. | `b01efb7` |
| Today | `#/today` | A dashboard whose cards can be dragged, resized and reset (layout saved). Visit stats; front-desk board (expected → waiting → with clinician → seen) with check in, call in, finish and no-show, each with undo; WhatsApp queue; clinicians' day with click-to-book; tomorrow's reminders; visits trend with a Details table; recalls due; clinician load; team activity. | `b01efb7` |
| Inbox | `#/inbox`, `#/inbox/:id` | Stats; All, Unread, Mine, Unassigned and Resolved filters; search by name, phone, text or label; triage view when no chat is open. Thread with day and new-message dividers, 24-hour window bar, template and automatic-reply tags, delivery ticks. Composer with reply and internal-note modes, quick replies and a template sheet ("/"). Assign, labels, resolve, pin, mark unread, copy phone, open in WhatsApp. Side panel: next visit (send reminder, reschedule), booking, last visit, clinical details (hidden by the privacy setting), team notes. Demo patients write in and answer; auto-replies and opt-out words apply. | `b01efb7`, `00a4304` |
| Patients | `#/patients` | Stats; search; consent and clinician filters; sort menu and sortable headers; tag chips and a Recall due chip; selection with bulk template, tag and export; row menu (book, template, recall, record, copy phone, WhatsApp); CSV export; new patient. Cards instead of a table on phones. | `d9f2a05` |
| Patient record | `#/patients/:id` | Identity card with tags, allergy banner and consent; contact links; clinical summary with the yearly-review recall block (send recall, book check-up); stats; upcoming visits with reminder status and Send reminder; WhatsApp panel; timeline grouped by month with filters and notes. | `d9f2a05` |
| Schedule | `#/schedule/:date/:view` | Day view (a column per clinician) and week view (clinician lanes per day, booked share per day). Drag to move, drag the bottom edge to resize, click free time to book, all with conflict, hours and lunch checks. Clinician filters, show cancelled, colour key, keys ← → T D W. Reminders for the next working day. To rebook list with next free times. CSV run sheet. Appointment drawer with status actions. | `8442555`, `dac4654` |
| Campaigns | `#/campaigns…` | Broadcasts (draft, scheduled, sending, sent; send now, schedule, unschedule, duplicate, delete; delivery stats) and templates (Meta-style statuses, usage, resubmit, delete). Broadcast composer page (template, audience with live counts, variables, schedule, preview). Template editor page (category rules, variables, buttons, live preview, submit and simulated review). | `0dc7d4d` |
| Reports | `#/reports` | Four- or twelve-week calendar periods compared with the weeks before. No-show rate with and without a reminder, reminder funnel, visits per week, visit mix, busiest-hours heatmap, booking channels, sortable clinician table (opens their week), inbox health (labels open a search). Details dialogs with tables and CSV; Export menu with four CSVs. | `0dc7d4d` |
| Settings | `#/settings/:section` | Summary tiles; every field saves as it changes ("Saved at …"). Clinic details and WhatsApp profile preview, opening hours. WhatsApp connection with a setup check, webhook, go-live checklist, developer code samples, Demo patients switch. Reminders: ruler, first reminder, second-reminder nudge, buttons, missed-appointment message, preview, Nudge now. Auto-replies with live previews and a tester. Team with rooms, days and edit. Privacy rules, consent breakdown and the chat clean-up ("Keep conversations for", run on load and daily). Appearance with a colour key. Data: backup, CSVs, restore and reset. A lasting warning when browser storage is full. Read-only for Members, except Appearance. | `0dc7d4d`, `00a4304` |
| Demo engine | none | Seeded data per day (fixed random seed), `upgrade()` for saved data, demo clock, delivery ticks, reminder outcomes, broadcast scheduler, demo patients (`src/core/sim.js`), restore with date shift. | all of the above |

Known gaps (each is a task in phase 1):
- The clinic time zone is stored but not used.
- There are no automated tests.
- The README is a single title line.

## 4. How the app is built

**Stack.** Plain JavaScript ES modules, Vite 6, GSAP 3 for animation. No framework and no
backend yet. Node 18 or later for tooling.

**Run it.**
- `node scripts/start-local-app.js` (or `npm run local:start`) starts, in the background: the
  project's private PostgreSQL (`.runtime/pgdata`, 127.0.0.1:5433), the API server
  (<http://127.0.0.1:8787/api/v1/health>) and Vite (<http://localhost:5173>), with logs in
  `.runtime/`. Without `.runtime/pgdata` or `server/.env` it starts the front end only.
  With the API up it also starts the live app (<http://localhost:5174>, `vite --mode live`):
  staff sign in and the data comes from the database. Test sign-ins are in
  `.runtime/test-logins.txt`; `cd server && npm run set-password -- <email>` makes new ones.
- `node scripts/stop-local-app.js` (or `npm run local:stop`) stops all three; the database
  shuts down cleanly with `pg_ctl`.
- `npx vite` runs it in the foreground.
- `npx vite build` writes `dist/` with `base: './'`. Delete `dist/` after a local check.

**Where things are.**

| Path | Responsibility |
|---|---|
| `index.html` | Shell markup, fonts, theme applied before first paint, `#app`, `#overlay-root`, `#toast-root`. |
| `src/main.js` | Start-up: prefs, clock, store, router. The broadcast scheduler and new demo-patient messages run in one tab only (Web Lock `wpp:scheduler`). |
| `src/config.js` | Brand, locale, demo day start (10:30). |
| `src/core/store.js` | The single state object: `db()`, `update(fn)`, `subscribe`, `reset`, `exportJSON`, `checkBackup`, `replaceAll`. Saves to `wpp:data:v1` (debounced 300 ms); adopts other tabs' saves; shifts dates when opened on a later day. |
| `src/core/select.js` | Read helpers with indexes cached per revision, and the WhatsApp rules: `canMessage`, `windowLeft`, `waitingOnUs`, `isOptOut`, `autoRepliesFor`, `openAt`, `toRebook`, `nextOpenSlot`, `recallsDue`… |
| `src/core/ops.js` | Every write. Returns undo functions where the UI offers Undo. Delivery simulation, reminders and nudges, the missed-visit message, broadcasts, templates, `receiveMessage` (the webhook-shaped entry point). |
| `src/core/sim.js` | Demo patients: replies to staff messages, new arrivals every 70–150 s. |
| `src/core/router.js` | Hash routes → page modules; `refresh` on every store change (one per animation frame); `update` when only the params change. |
| `src/core/dom.js` | `html` tagged template (escapes), `raw`, `setHTML`, `keepInputs`, delegated events `on`/`onAll`. |
| `src/core/{clock,format,prefs,activity,anim,icons,ui,download}.js` | Demo clock, date and number formats, appearance prefs, team activity log, motion, icons, small UI atoms (`pill`, `stat`, `avatar`…), CSV download. |
| `src/ui/` | Shell, overlays (modal, drawer, popover, confirm), toasts, forms (appointment, patient, template send, invite, connect), charts, Today's tiles, the search palette, WhatsApp previews. |
| `src/pages/` | One module per route (see the route table in `router.js`). |
| `src/data/defs.js`, `src/data/seed.js` | Labels, statuses, visit types and colours; the generated data, `REMINDER_DEFAULTS`, `MISSED_TEMPLATE`, `upgrade()`. |
| `src/styles/` | `base.css` (tokens, themes), `layout.css` (shell), `components.css`, `pages.css` (one commented block per page). |

**How data flows.**
1. A page renders from `db()` and `select.js` with `html` and `setHTML`.
2. Elements declare handlers by name (`data-action`, `data-change`, `data-input`, `data-submit`,
   `data-keydown`), and the page registers them with `onAll`.
3. Handlers call `ops.js`, which calls `update(fn)`. The revision goes up, subscribers run, and
   the router refreshes the page on the next frame.

**Browser storage.**

| Key | Holds |
|---|---|
| `wpp:data:v1` | All app data |
| `wpp:prefs` | Theme, accent, density |
| `wpp:clock:v1` | Demo clock offset for the day |
| `wpp:layout:v1` | Today's card layout |

**The data, briefly.**
- `clinic`: details, `hours[0..6]` and `slotMins`.
- `whatsapp`: connection, IDs, webhook, `fields`, `checklist`, `simulate`.
- `reminders`: `enabled`, `first`, `sendAt`, `templateId`, `askConfirm`, `nudge`, `missed`.
- `autoReplies`: `away`, `greeting` and keyword `rules`. Also `savedReplies`.
- `privacy`: `requireOptIn`, `hideClinical`, `retentionMonths`, `optOutWords`.
- `team` (access Admin, Member or Clinician) and `clinicians` (room, `days`, `color` 1–5).
- `patients`: consent, tags, allergies, conditions, `lastCheckup`, notes.
- `appointments`: `start`, `dur`, `type`, `status`, `source`, `reminder` state.
- `conversations`: `messages` with `dir` in, out or note, ticks, template, `auto`; labels,
  assignee, pinned, unread, `lastInboundAt`.
- Also `templates`, `broadcasts`, `notifications`, `activity` and `meta.userId`.

Statuses and labels live in `defs.js`.

## 5. Conventions and known traps

Each of these cost time once. Follow them.

1. **`html` escapes everything you interpolate.** Markup or attribute text built as a string
   must go through `raw()`. The old Settings switches never saved because `${attrs}` became
   `data-change=&quot;…&quot;`. It also renders `true` and `false` as nothing, so a state
   attribute needs `String(…)`: `aria-pressed="${String(on)}"`.
2. **Action names must be unique.** Within a page's `onAll` map, a repeated key silently wins:
   the Patients row menu was dead because `pt-more` was also the Show more button. Overlays
   stack their handlers on top of the page's. Prefix names with the page (`today-`, `ibx-`,
   `pt-`, `pf-`, `sch-`, `bc-`, `te-`, `rep-`, `set-`). Inbox's composer and Campaigns both use
   `cmp-`; that is safe only because they are never mounted together, so don't add more `cmp-`
   names.
3. **Pages re-render on every store change.**
   - Keep what is typed with `keepInputs`.
   - Keep transient UI state (filters, open panels) in module variables.
   - Don't write to the store during render; the mark-read pattern in Inbox shows how to do it
     safely in `refresh`.
4. **New stored fields need defaults in two places:** in `seed()` and in `upgrade()`, which runs
   on load and on restore. `upgrade()` must be safe to run twice and must not re-add something
   the owner deleted (see how `missed_appointment` is added only once).
5. **Every visible control works against the store.** No toast-only buttons. If a thing needs
   the server, the screen says so plainly.
6. **WhatsApp rules.**
   - Free-form messages only within 24 hours of the patient's last message; templates
     otherwise.
   - Never message someone who opted out.
   - "Only message patients who opted in" blocks pending patients.
   - Automatic replies follow the same rules.
   - An opt-out word opts the patient out and nothing is sent back.
7. **Colour carries meaning, never alone.**
   - Saffron (`--now`) means now, waiting or late, and nothing else.
   - Green (`--wa`) means WhatsApp or sending.
   - Red means danger or a no-show.
   - Always pair colour with text or an icon.
8. **Time.**
   - App time comes from `now()` in `clock.js`, never `Date.now()`.
   - A date in another year shows the year.
   - Day labels keep their capitals ("on Dec 6", not "dec 6").
9. **Two copies of a module (Windows and Vite).** A drive-letter case mismatch loads modules
   twice; `vite.config.js` pins the root. In browser tests, `import('/src/core/store.js')` can
   return a second, empty copy after a hot update. Import the exact URL the page loaded instead:
   `performance.getEntriesByType('resource')`, the one with `?t=`.
10. **Git Bash rewrites arguments that start with `/`** into Windows paths. Prefix headless
    browser commands with `MSYS_NO_PATHCONV=1`. Once a typed "/" became a local folder path in
    a page.
11. **Demo patients keep writing in.** Tests that count messages should switch them off
    (Settings › WhatsApp › Demo patients) or allow for arrivals. In page scripts, stub
    `Math.random` briefly for a deterministic path and restore it after.
12. **The generated data is deterministic per day** (`mulberry32(240913)` with today's date), so
    a test can rely on it with a fixed clock.
13. **Accessibility basics.**
    - Buttons for actions and links for navigation.
    - `aria-label` on icon buttons; `aria-pressed` or `aria-sort` where state shows.
    - Visible focus.
    - Dialogs trap focus and give it back.
    - Motion honours `prefers-reduced-motion` (`anim.reduced()`).
    - Text is at least 4.5:1 in both themes. `--faint` is for borders, icons and
      placeholders, never text; hints use `--muted`. A new colour for text gets checked
      against `--surface` and `--surface-2` in light and dark.
    - Every chart has a Details button with the same numbers as a table.
    - Something that arrives on its own (a new message) is announced through the shell's
      polite live region (`data-slot="announce"`), fed by the `wpp:inbound` event.
14. **Copy.**
    - Sentence case and plain verbs; the button says what happens.
    - Errors say what to do next.
    - No exclamation marks.
    - Speak to front-desk staff, not developers.
15. **Roles.** `can('settings')` in `select.js` is the one check: only Admins change settings
    and the team; Members and Clinicians use everything else.
    - Settings wraps each section in `<fieldset class="set-fieldset">`, disabled for
      non-Admins, with a note naming the admins. Appearance stays open (it is per browser).
    - A new settings control needs nothing extra as long as it is a native input, select or
      button inside the section. A control elsewhere that changes settings or the team must
      check `can('settings')` itself.
    - The demo switches user from the sidebar's user menu (`switchUser` in `ops.js`). This is
      a front-end rule only; the server enforces roles in B4.

## 6. Design system

The design is original; it is not Tend's.
- **Tokens.** In `src/styles/base.css`, with light and dark each chosen on purpose rather than
  inverted.
- **Accents.** Set on `data-accent`: `harbor` (default navy), `teal`, `rose`, `ink`.
- **Density.** `comfortable` or `compact`, on `data-density`.

| Role | Token (light) | Meaning |
|---|---|---|
| Primary | `--primary` `#173c66` navy | Main actions, selection, links |
| Now | `--now` `#f2a516` saffron | Now, waiting, late: the clock, wait timers, overdue recall |
| WhatsApp | `--wa` `#137840` green | Sending, WhatsApp, confirmed |
| Danger | `--red` `#c0362e` | Destructive actions, no-show, allergy |
| Others | `--sky`, `--violet`, `--teal`, `--rose`, `--amber`, `--gray` with `*-soft` | Labels, tags, chart series |
| Clinicians | `--clin-1` … `--clin-5` | One colour per clinician |
| Surfaces | `--bg`, `--surface`, `--surface-2/3`, `--line`, `--line-soft` | Page, cards, wells, borders |
| Text | `--ink`, `--ink-2`, `--muted`, `--faint` | Body, secondary, hints; `--faint` only for placeholders, borders and icons |

**Type.**
- Bricolage Grotesque (`--display`) for titles and big numbers.
- Onest (`--font`) for everything else.
- A monospace (`--mono`) for IDs and code.

**Components.**
- In `components.css`: buttons (`btn--primary`, `--wa`, `--danger`, `--ghost`, sizes), card,
  stat tile (`stat()`), pill (`pill()`), segmented control, chips, switch, fields, menu and
  popover, modal and drawer, toast, table, empty state, banner, WhatsApp previews (`wa-bubble`,
  `wa-msg`, `wa-screen`).
- Charts in `src/ui/charts.js`: `lineChart`, `columns`, `heatmap`, `segBar`, `hbars` and a shared
  tooltip.

**Charts.**
- A hover read-out on every chart.
- A legend when there are two or more series.
- Text never in a series colour.
- Single-hue scales for amounts.
- 2 px gaps between segments.
- Palettes checked for colour blindness.
- Every chart has a table view (Details).

**Layout.**
- Widths that must work: 1528 (desktop), about 1000, and 390 (phone).
- The page never scrolls sideways; wide tables scroll inside their card.
- Dark mode is checked on every screen that changes.

## 7. How a task is done

1. **Understand.** Read the task block and the code it touches. If it depends on an open
   decision (section 11), ask the owner first and record the answer.
2. **Compare (demo tasks only).**
   1. Open the Tend route in the headless browser.
   2. List its behaviours (menus, drawers, empty states, keyboard).
   3. Compare them with ours.
   4. Keep only real gaps; parity is not a goal in itself.
3. **Say the approach** in two or three lines before building.
4. **Build in small steps.**
   - Writes go through `ops.js`.
   - New data gets defaults in `seed()` and `upgrade()`.
   - UI uses the design system.
   - Reuse what exists before adding something new.
5. **Check** with the quality gate (section 8). Fix what it finds and check again.
6. **Record it here.**
   - Mark the task `[x]` and add a "Done:" line with the date.
   - Add a progress-log entry with the files changed.
   - Add anything new you found as a new task instead of quietly widening this one.
7. **Report to the owner.**
   - What changed, in a short table.
   - How it was checked.
   - Any data touched.
   - What is next.
   - End with the question, as its own paragraph: "Shall I commit and push … and redeploy the
     demo site?"
8. **Ship only when asked** (section 9).

## 8. Quality gate

Every task passes all of these before it is reported as done.

- [ ] `npx vite build` passes. Delete `dist/` afterwards.
- [ ] The touched routes pass `verify-headless.sh` at 1528, 1000 and 390 px and in dark mode:
  no page wider than the window and no console errors. The screenshots have been looked at, not
  just generated.
- [ ] The feature has been used for real: clicked through, or driven through the app's own
  modules, with the stored data checked.
- [ ] The rest still works: Today, Inbox, Patients, Schedule, Campaigns, Reports and Settings
  open with a clean console. `verify-headless.sh` with no routes checks all of them.
- [ ] The automated tests for the touched areas pass: `/clinicqa changed` (smoke plus the
  suites for the changed files). No new failures; known issues stay listed under their tasks.
- [ ] Test data is left as found.
  - The headless browser has its own storage, which is why it is the default.
  - In the owner's Chrome, back up `wpp:data:v1` before testing and restore or revert after,
    and say what changed.
- [ ] Headless leftovers are removed with `cleanup-headless.sh` (the `.gstack/` folder and its
  `.gitignore` line).

**Tools.**
- **Headless browser.** `.claude/skills/clinicdev/scripts/verify-headless.sh [routes…]`, using
  gstack browse.
- **Automated tests.** `/clinicqa` runs about 200 tests in the headless browser
  (`.claude/skills/clinicqa/scripts/run-qa.sh`; `--changed`, `--suites`, `--tests`). Test runs
  and `verify-headless.sh` share one headless browser, so don't run them at the same time.
- **Chrome.** When it is connected (the owner can watch), use the claude-in-chrome tools: an
  iframe of 1000 or 390 px for widths, and `document.documentElement.dataset.theme='dark'` for
  dark mode.
- **Downloads.** Check CSV and JSON exports without saving files: patch
  `HTMLAnchorElement.prototype.click`, then read the blob with `fetch`.

## 9. Git, the public demo and local-only files

**What never gets committed** (it stays on this machine):
- `scripts/`, `.claude/`, `.gstack/`, `.runtime/`, `dist/`
- the `local:start` and `local:stop` lines in `package.json`
- `package-lock.json` (until decision D1)

**When to ship.** Commit, push and redeploy only when the owner asks. They usually say "commit
and push and update the demo link".

**Staging.**
- Use `.claude/skills/clinicdev/scripts/safe-stage.sh <files…>`.
- It refuses local-only paths.
- It stages `package.json` as a copy without the local lines, so the file on disk keeps them.
- It then checks the index.

**Commit messages.**
- An imperative subject of 72 characters or fewer, naming what users will notice.
- A body grouped by area, in short bullets.
- End with the attribution line the session's instructions give; so far,
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- One commit per task when the files allow it.

**Push.** `git push origin main`.

**Public demo.**
1. Run `.claude/skills/clinicdev/scripts/deploy-demo.sh`. It refuses while app files have
   uncommitted changes. It builds, commits `dist/` onto `gh-pages` through a separate index,
   pushes, and prints `BUNDLE=…`.
2. Run `deploy-demo.sh --wait <bundle>` in the background until the live page serves the new
   bundle. Pages takes about 30–90 s.
3. Report the commit hash and <https://smartreyk7.github.io/WhatsappPlusClinic/>.

**The same deploy by hand**, for reference:
1. `npx vite build` and `touch dist/.nojekyll`.
2. `GIT_INDEX_FILE=<absolute temp path> git --work-tree=dist add -A -f .`
3. `write-tree`, then `commit-tree -p origin/gh-pages`.
4. `git push origin <sha>:refs/heads/gh-pages`.
5. Delete `dist/`.

A fresh `git init` repo in a temp folder fails here, because its hash format differs from the
remote.

## 10. Roadmap

Phases run in order, but a ready task from a later phase may be taken when the earlier phases
only have blocked tasks left.

### Phase 0: Demo parity (done)

- [x] **P0.1** App shell, Inbox rebuild, Today as a customizable dashboard · L
  - Done: `b01efb7`.
- [x] **P0.2** Schedule as a drag-and-drop planner with a real week view · L
  - Done: `8442555`.
- [x] **P0.3** Campaigns: broadcasts, templates, composer and template editor · L
  - Done: `0dc7d4d`.
- [x] **P0.4** Reports: weekly charts, reminder funnel, heatmap, clinician table, exports · L
  - Done: `0dc7d4d`.
- [x] **P0.5** Settings: autosave, hours, reminders, auto-replies, team, privacy, data · L
  - Done: `0dc7d4d`.
- [x] **P0.6** Patients list and patient record · L
  - Done: `d9f2a05`.
- [x] **P0.7** Live inbox: demo patients, auto-replies and opt-out applied · M
  - Done: `00a4304`.
- [x] **P0.8** Schedule: To rebook, CSV run sheet, booked share in the week view · M
  - Done: `dac4654`.
- [x] **P0.9** Development plan (this file) and the `/clinicdev` command · M
  - Done: 2026-12-10. The plan is in the repo (D11); the command lives in `.claude/` and stays
    on this machine.

### Phase 1: Harden the demo

- [x] **H1** Close dialogs and drawers when the page changes · S
  - Why: the router closes popovers on navigation but not modals or drawers. Back, Forward or a
    link inside a drawer leaves it open over the next page.
  - Do:
    - Add `closeOverlays()` to `src/ui/overlay.js`. It closes every modal and drawer through
      its normal close, so `onClose` runs and a `confirmDialog` resolves as cancelled.
    - Call it in `go()` in `src/core/router.js` next to `closePopovers()`.
  - Done when:
    - With Schedule › To rebook open, Back closes it.
    - A confirm dialog closed this way returns "cancel".
    - Focus lands on the new page.
  - Done: 2026-12-11 (`9cf4443`) · Any page change (a link, Back, Forward) closes every dialog, drawer and
    the search palette, top one first, as Cancel would. When focus was inside one, it moves to
    the page instead of back to the old page's button. /clinicqa SMK-09 checks all three.
- [x] **H2** Warn when browser storage is full · S
  - Why: `save()` in `store.js` swallows the error. Work goes on in memory and is lost on
    reload, without a word.
  - Do:
    - On the first failed save, show one lasting warning: "Changes aren't being saved: this
      browser's storage is full. Download a backup in Settings › Data, then clear old chats or
      reset."
    - Link it to Settings › Data.
    - Clear it once a save succeeds.
  - Done when: with `localStorage.setItem` stubbed to throw, the warning appears once. After the
    stub is removed, the next change clears it.
  - Done: 2026-12-13 · `e7214fa` · `save()` announces a change between saving and failing (`wpp:save`);
    the app shows one lasting warning toast linking to Settings › Data and removes it on the
    next good save. `toast()` gained `timeout: 0` (lasting), `link`, and returns its dismiss.
    The copy says "reset the demo data" instead of "clear old chats", which nothing can do yet
    (H3).
- [x] **H3** Apply "Keep conversations for" · M
  - Why: Settings › Privacy stores `retentionMonths`, but nothing deletes anything. Demo patients
    make chats grow (about 1.6 MB of roughly 5 MB used).
  - Do:
    - Add `purgeOldMessages(state, months)`. It removes messages older than the cutoff, drops a
      resolved conversation left empty, and keeps open chats' recent history.
    - Run it after `upgrade()` on load and once a day.
    - Log "Removed N messages older than M months" to team activity.
    - Show the last clean-up under the setting.
  - Done when: a unit-style check with old messages passes. Lowering the setting removes older
    messages after reload, and Settings › Data shows the smaller size.
  - Done: 2026-12-13 · `e7214fa` · `purgeOldMessages()` and `applyRetention()` in `ops.js` remove messages
    and notes older than the setting. A resolved chat emptied this way is deleted; an open one
    stays hidden with its unread count cleared. Runs on load and daily (scheduler tab), logs
    "Automation removed N messages older than M months", and stores `privacy.lastCleanup`
    (defaults in `seed()` and `upgrade()`). Settings › Privacy shows the last clean-up, or
    that a changed setting applies at the next one. Demo dates never age, so in the demo it
    only removes planted old messages; growth from demo patients is H17.
- [ ] **H4** Settle what the clinic time zone does · S
  - Why: Settings › Clinic offers a time zone that nothing uses; all times follow this
    computer's clock.
  - Do: carry out D4, the recommendation being to disable the select with "Times follow this
    computer's clock until the app runs on a server".
  - Done when: the screen no longer promises something it doesn't do.
  - Needs: D4
- [x] **H5** Patients list as cards on phones · M
  - Why: at 390 px the table scrolls sideways and shows only name and age.
  - Do:
    - Below 640 px, render each patient as a card: name, phone, next visit with its status,
      consent, tags, and the row menu.
    - Keep selection and the bulk bar.
  - Done when: at 390 px all of it is visible without sideways scrolling, selection and bulk
    actions work, and 1000 px is unchanged.
  - Done: 2026-12-13 · `e7214fa` · Below 640 px each row is a card: checkbox, name and phone, chat and
    menu buttons; next visit with its status beside the consent pill; tags (hidden when
    none). Age, clinician and last visit stay on the record. The header keeps select-all and
    the Patient sort. CSS in `pages.css` plus cell class names; 640 px and wider unchanged.
- [x] **H6** Admins and Members: enforce what Settings already says · M
  - Why: Settings › Team says "Admins can change settings and the team. Members can use
    everything else", but nothing enforces it.
  - Do:
    - Add a `can(action)` helper based on `me().access`.
    - For Members, Settings sections other than Appearance are read-only with a one-line note,
      and Team, WhatsApp, Privacy and Data actions are disabled.
    - Add "Switch user" to the account menu for the demo (Maya, Admin; Tom, Member).
  - Done when: as Tom, settings can't be changed and the reason shows; as Maya, nothing changes.
    The rules are written into section 5.
  - Done: 2026-12-13 · `e7214fa` · `can('settings')` in `select.js`. For non-Admins every Settings
    section but Appearance sits in a disabled `<fieldset>` under "Only admins can change these
    settings. Ask Maya Fernandes or Ines Duarte." The sidebar's user block opens "Demo: switch
    user" (active front-desk staff; `switchUser` in `ops.js`). Rule 15 in section 5. Note:
    a Member can't download the backup that the H2 storage warning points to.
- [x] **H7** Replace "Send test message" with a real setup check · S
  - Why: Settings › WhatsApp › Send test message only shows a toast.
  - Do: rename it "Check setup" and run real checks on the stored configuration:
    - connected
    - webhook URL uses https
    - verify token is at least 8 characters
    - `messages` is subscribed
    - the reminder template is approved
    - the missed-appointment template exists if that message is on
    - auto-reply texts are filled in
    Show a pass or fix list that links to each setting. The real test message comes in B5.
  - Done when: each failing condition is reported with a link, and a correct setup passes.
  - Done: 2026-12-13 · `e7214fa` · "Check setup" (connected or not) shows a live list of the seven checks
    under the Connection card: "All 7 checks pass", or "N things to fix before going live"
    with a Fix per item. Fix focuses the field on the same page (callback URL, token, the
    messages chip), opens Reminders, Campaigns › Templates or Auto-replies, or opens Connect.
    The URL check is the same rule the field uses when saving. /clinicqa SET-06 checks it.
- [x] **H8** Accessibility pass · M
  - Do:
    - Walk every page with the keyboard only: tab order, visible focus, Escape closes.
    - Name every icon button.
    - Make sure every chart has its table (Details).
    - Check text contrast of `--now-ink`, `--amber` and the soft pills in both themes; fix
      tokens below 4.5:1.
    - Add a polite live region for new inbox messages.
    - Check reduced motion.
  - Done when: the findings are fixed or listed as tasks, and section 5 notes any new rule.
  - Found by /clinicqa (2026-12-10):
    - A11Y-03: the date picker on Schedule (`sch-date`, day and week) has no label.
    - A11Y-10: 37 text elements are under 4.5:1 in light mode, many at 3.99:1, for example the
      sidebar badges, the "Remind tomorrow" button, the change figures and the chat times on
      Today.
    - A11Y-11: 4 are under the minimum in dark mode: the timeline hour labels, activity times,
      "Not booked" on Patients, and the reminder ruler numbers (2.07:1).
    - TOD-16: the Today range (2W / 30D) and team activity (All / Mine) buttons render
      `aria-pressed=""`, because `html` drops `true` and `false` (`src/core/dom.js:19`). Wrap
      the value in `String(…)` at `src/pages/today.js:604` and `:699`, as other pages do.
    - These tests pass once the task is done.
  - Done: 2026-12-13 · `e7214fa` · Text contrast is at least 4.5:1 on 22 views in both themes (main
    pages, a patient record, an open chat, every settings section, templates, the composer,
    the week view, the palette and the New menu): `--muted`, `--wa`, `--wa-strong`, `--red`,
    `--teal` and `--gray` darkened a little, `.faint` text now uses `--muted`, and four small
    labels moved off `--faint`; dark mode got dark text on the green ruler number and the
    solid danger button. Every control on 30 views has a name; the Schedule date picker got
    one. `aria-pressed` on Today's 2W/30D and All/Mine is now "true"/"false". The Visits chart
    has a Details button that opens a table of seen and no-shows per day. A polite live
    region says "New WhatsApp message from … N unread." when a patient writes or asks to
    reschedule. Keyboard walk: focus visible everywhere, Escape closes dialogs, menus and the
    palette, focus returns. Reduced motion: no CSS animation runs and the GSAP helpers check
    `reduced()`. Not confirmed: once, a hidden unlabelled input on Schedule took a Tab stop;
    it did not happen again in four tries. Accent themes other than the default: see H18.
- [ ] **H9** Write the README · S
  - Do: what the app is, how to run, build and check it, the folder map in brief, and pointers
    to this plan and to the public demo.
  - Done when: a new developer can run the app from the README alone.
  - Needs: B2 (decided 2026-12-13: write it once, with the server, instead of twice)
- [x] **H10** Performance at twice the data · M
  - Why: every store change refreshes the page; Reports does heavy sums; data grows with demo
    patients.
  - Do:
    - Time `refresh` on Today, Inbox, Schedule and Reports with the data doubled.
    - Fix hotspots: memoise per revision, and skip re-rendering what hasn't changed.
  - Done when: `refresh` is under about 30 ms on Today, Inbox and Schedule, and Reports paints
    in under 300 ms on a mid-range laptop.
  - Found by /clinicqa PERF-04 (2026-12-10): with twice the data, Today redraws in 31 ms and
    Schedule (day) in 33 ms. Everything else is within target.
  - Done: 2026-12-13 · No code change needed: PERF-04 passed in five full runs on
    2026-12-13 (the borderline 31–33 ms came down with H11's cache fix and H12). Its
    `known: 'H10'` is removed, so a slowdown now shows as a failure.
- [x] **H11** Another tab's changes can show stale records · S
  - Why: `idx()` in `src/core/select.js` rebuilds its lookups only when `rev` changes. When this
    tab adopts another tab's data (the `storage` event in `store.js`) and that data carries the
    same `rev`, as happens when both tabs made the same number of changes, pages keep showing
    the old patients, visits and chats until the next change.
  - Do: rebuild the index when the state object itself changes too (keep `state` in the cache
    and compare it), or bump `rev` past the current one when adopting other data.
  - Done when: /clinicqa PER-05 passes.
  - Done: 2026-12-13 · `e7214fa` · `idx()` keeps the state object in its cache and rebuilds when the
    object changes, not only when `rev` does, so another tab's data, Reset and Restore always
    show at once. PER-05 passes.
- [x] **H12** Fields changed by the app show their old value after a redraw · S
  - Why: Patient record and Settings redraw with `keepInputs(root, render)`
    (`src/pages/patient.js:331`, `src/pages/settings.js:1193`). `keepInputs`
    (`src/core/dom.js:44`) puts back the previous value of every named field, so a value the
    app itself changed loses to the old one on screen:
    - Undo a consent change on a record: the store says Pending, the menu still says Opted in.
      The same happens when a patient opts out in the inbox while their record is open.
    - Settings › WhatsApp › New verify token: the store has the new token, but the field (and
      its Copy button) still give the old one.
  - Do: keep typed values only for the field that has focus or was edited since the last
    render (mark it on `input`), and let every other field take the stored value. Check the
    other Settings fields that code can change: restore, reset and Copy hours.
  - Done when: /clinicqa PAT-15 and SET-23 pass.
  - Done: 2026-12-13 · `d679377` · `keepInputs` keeps a field's value only when the user changed it from
    what the last render drew (`defaultValue`, `defaultChecked`, `defaultSelected`); every
    other field shows the new render. Consent undo, a new verify token and Copy Monday's
    hours now show on screen; a half-typed note or a field being typed in still survives a
    redraw. PAT-15 and SET-23 pass.
- [x] **H13** To rebook suggests times the booking form can't book · S
  - Why: the To rebook drawer suggests `nextOpenSlot` (`src/pages/schedule.js:186`), which
    finds free time in 5-minute steps (`nextFree` in `src/core/select.js`). The booking form
    only offers times on its `slotMins` grid from opening time (`src/ui/forms.js:169`). When
    the suggestion isn't on the grid, the form quietly swaps in the nearest free grid time
    (`src/ui/forms.js:191`), which can be hours away: "Next free: 9:20" opened the form at
    15:15.
  - The same mismatch on the planner (found 2026-12-11): a click on free time snaps down to
    the grid (`slotAt`, `src/pages/schedule.js:539`). Right after a visit that ends off the
    grid, the free time looks bookable but says "That time is already booked": Dr c1 is free
    from 11:50, and a click at 11:51 snaps to 11:45.
  - Do: suggest only times on the form's grid (opening time plus whole `slotMins` steps,
    skipping lunch), or let the form keep a free time that is off the grid. On the planner,
    snap a click to the first free start at or after the slot it falls in (the end of the
    visit before it), so visible free time can always be booked.
  - Done when: /clinicqa SCH-13 and SCH-19 pass.
  - Done: 2026-12-13 · `e7214fa` · The booking form keeps the time it was opened with (a To rebook
    suggestion, a planner or timeline click, the visit being moved) as an extra choice when
    it is free and off the grid, instead of swapping in another time; Save accepts it. A
    planner click just after a visit that ends inside a slot starts at that visit's end
    (`endOf` is now exported from `select.js`). Checked on Monday Dec 14: a click after a
    visit ending at 9:40 opened and booked 9:40; an 8:35 suggestion opened at 8:35. SCH-13
    passes; SCH-19 skips on a closed day (H16) and its case was checked by hand.
- [x] **H14** Today: the Reminders card hides its Send button at 1000 px · S
  - Why: found by the /clinicqa visual pass. In the grid layout every tile body is
    `.tile-fill` (`flex: 1 1 0; overflow: auto`, `src/styles/components.css:125`). At 1000 px
    the "Reminders for tomorrow" body (`src/pages/today.js:346`) holds 347 px of content in
    268 px, because `.remind__foot` wraps onto two lines. The card's main action, "Send 21
    reminders", and the "patients not on WhatsApp" note sit under an inner scroll that is easy
    to miss. The screenshot shows the button cut in half. At 1528 px it fits (268 of 268).
  - Do: size the tile to its content when the grid row is measured, or keep `.remind__foot`
    out of the scrolling part so it stays pinned at the bottom of the card. Check the other
    tiles at 1000 px for the same thing.
  - Done when: at 1000, 1528 and 390 px the Send button and the note are fully visible
    without scrolling inside the card.
  - Done: 2026-12-13 · The Send button and the "not on WhatsApp" note moved into a pinned
    card footer (`.card__foot`, kept from shrinking in the grid like the header). On cards
    400–560 px wide the four numbers stay in one compact row (two rows only below 400 px),
    and the progress bar no longer collapses to nothing (it was squeezed at every width).
    Measured at 1528, 1000 (light and dark) and 390: everything visible. Other tiles that
    scroll at 1000 px are the long lists (WhatsApp, Recalls due), which is intended.
- [x] **H15** Today: the Visits chart cuts off its last date label · S
  - Why: found by the /clinicqa visual pass. The x-axis labels are centred on their day
    (`text-anchor: middle`), and `.trend__chart` clips its content
    (`overflow: hidden`, `src/styles/pages.css:230`). The last label ("Dec 10") ends past the
    chart's right edge (962 px against 959 px at 1000 px wide), so it shows as "Dec 1". This
    happens at 1000 and 1528 px, in both themes.
  - Do: anchor the first and last labels to the inside (`start`/`end`), or leave a right
    inset in the chart's scale that is as wide as half a label.
  - Done when: every axis label is fully inside the chart box at all three widths.
  - Done: 2026-12-13 · In the shared charts (`src/ui/charts.js`) the last x-axis label ends
    at its point (line charts without end values) or at its column's right edge (column
    charts), instead of being centred past the edge. Measured on Today (2W and 30D) and
    both Reports charts at 1528, 1000 and 390: no label cut off, none closer than 3 px. The
    Reports "Visits per week" chart had the same cut-off ("This week" at 390 px).
- [x] **H16** /clinicqa tests fail when today is a closed day · S
  - Why: found on Sunday 2026-12-13. Eight tests assume today is a working day and fail with
    or without any change: RUL-06 (next opening lands a week late), OPS-03 (the away reply
    fires), OPS-12 to OPS-15 (no visit today, so `undefined.id`), SCH-01 and SCH-04. A red run
    on a weekend hides real failures.
  - Do: in those tests, pin the demo clock to a working day (a weekday from the seeded hours),
    or pick visits and hours relative to the next open day instead of today.
  - Done when: `run-qa.sh --tests RUL-06,OPS-03,OPS-12,OPS-13,OPS-14,OPS-15,SCH-01,SCH-04`
    passes on a Sunday and on a weekday.
  - Done: 2026-12-13 · Test-only fixes in the local /clinicqa suites, no app change: RUL-06
    takes Monday as the day after its Sunday; OPS-03 expects only the away message when the
    clinic is closed; OPS-12 to OPS-15 use the next working day's visits when today is
    closed; SCH-01 expects Previous to land on the open day before, then returns with
    Today; SCH-04 uses the next open day. All 8 pass on Sunday, and the rules, ops and
    schedule suites pass in full (58). Not yet run on a weekday: there each change takes
    the same path as before.
- [-] **H18** Check contrast in the teal, rose and ink accents · S
  - Why: H8 checked contrast with the default accent only. The other accents change
    `--primary` and the colours that follow it.
  - Do: run the same contrast scan with `data-accent` set to `teal`, `rose` and `ink`, in both
    themes, and fix any token under 4.5:1 (3:1 for large text).
  - Done when: the scan is clean for every accent in both themes.
  - Dropped for now: 2026-12-13 · the accent themes are a demo extra. If the real app keeps
    them, check them in phase 5 before the first clinic goes live.
- [-] **H17** Demo chats grow without limit · S
  - Why: found while doing H3. The store moves every date forward when the app is opened on a
    later day (`shift()`), so no demo message ever gets older than a few days, and "Keep
    conversations for" (12 months or more) never removes any. Meanwhile demo patients add a
    message every minute or two while a tab is open, and the data only grows towards the
    5 MB storage limit (H2 warns when it is reached).
  - Do: cap what the demo itself adds, for example by trimming the oldest messages that demo
    patients sent once a chat holds more than a set number, leaving staff messages and seeded
    chats alone. The clean-up should run where H3's runs (on load and daily).
  - Done when: a tab left open for a simulated week of demo arrivals stays under a fixed size,
    and the seeded chats are unchanged.
  - Dropped: 2026-12-13 · demo-only; it comes from `shift()`, which the real server doesn't
    have. If the demo's storage fills, H2's warning and Reset cover it.

### Phase 2: Tests and CI

`/clinicqa` (a local skill) already runs about 200 of these checks in a headless browser. T1
to T3 bring committed tests that anyone can run and that CI can run on every push.

- [ ] **T1** Unit tests for the rules that matter · M
  - Why: WhatsApp rules, rebooking, reminders and restore are easy to break silently.
  - Do:
    - Add Vitest with happy-dom and an `npm test` script.
    - Add a `freshStore(day)` helper with a fixed clock.
    - Test `format.js`; `select.js` (`canMessage`, `windowLeft`, `waitingOnUs`, `isOptOut`,
      `autoRepliesFor`, `openAt`, `nextOpening`, `toRebook`, `nextOpenSlot`, `recallsDue`);
      `ops.js` (`receiveMessage` with opt-out and auto-replies, `setApptStatus` no-show → missed
      message with fake timers, `sendNudges`); and `store.js` (`checkBackup`, `upgrade` run
      twice, date shift on restore).
  - Done when: `npm test` passes locally with at least 60 focused tests.
  - Needs: D1, D2
- [ ] **T2** Browser smoke tests · M
  - Do:
    - Use Playwright to open every route at three widths and both themes: no console errors,
      no sideways page.
    - Run five flows: book a visit and see it in Schedule; reply in Inbox and get an answer;
      check in, call in and finish on Today; send tomorrow's reminders; back up and restore in
      Settings › Data.
  - Done when: `npm run e2e` passes headless.
- [ ] **T3** Checks on every push (GitHub Actions) · S
  - Do: install, build, then run unit tests (and T2 if present) on push and pull request.
    Deploying stays manual unless D3 says otherwise.
  - Done when: the workflow passes on `main`.
  - Needs: D3

### Phase 3: Clinic workflows beyond the demo

- [ ] **F1** Import patients from a spreadsheet · L
  - Why: a clinic starts with the patient list it already has.
  - Do: Settings › Data › Import.
    - Upload a CSV and map its columns: first, last, phone, email, birth date, sex, clinician,
      consent and the consent date.
    - Preview with checks: phone format, duplicates by phone, required fields.
    - Import as new patients, with consent pending unless the file gives an opt-in with a date.
    - Show a summary with Undo.
  - Done when:
    - Importing the Patients CSV export into a reset clinic round-trips.
    - Duplicates and bad rows are listed.
    - Undo removes the import.
- [ ] **F2** Messages in the patient's language · M
  - Why: about 30% of patients prefer another language, and templates already carry a language.
  - Do:
    - Allow language variants of a template (same name, another language).
    - When sending, use the patient's language if that variant is approved, else English, and
      show which one was used.
    - The template editor can add a variant.
  - Done when: a Spanish-speaking patient gets the approved Spanish reminder, and the fallback
    is visible.
- [ ] **F3** Waitlist for earlier times · M
  - Do:
    - Mark a booked visit "wants an earlier time".
    - When time frees up (cancel, no-show, move), Schedule offers it to matching waitlist
      patients: same clinician, and the visit fits.
    - The offer goes out as a template; the first to accept is moved. Demo patients accept in
      the demo.
  - Done when: cancelling a visit surfaces matching patients, and accepting an offer moves the
    visit and frees the old slot.
- [ ] **F4** Add and remove clinicians · M
  - Do:
    - Settings › Team can add a clinician (room, days, colour) and remove one with no future
      visits.
    - Schedule, Today, Reports and the filters adapt.
  - Done when: a sixth clinician appears everywhere with a colour that is distinct and checked
    for colour blindness.
  - Needs: D10
- [ ] **F5** Recall automation · M
  - Do:
    - Settings › Reminders › Recalls: send `annual_review_due` once to patients newly overdue,
      opted in only, at most once per 90 days, at a set day and time each month.
    - The patient record shows when a recall went out.
  - Done when: due patients get exactly one recall; Reports and the patient record show it.
- [ ] **F6** Print the day · S
  - Do: a print stylesheet for the Schedule day view and a printable run sheet (one page per
    clinician), from the Schedule header.
  - Done when: the print preview shows clean pages without navigation, in black and white.
- [ ] **F7** Find and merge duplicate patients · M
  - Do:
    - Find patients sharing a phone or email.
    - Review side by side, then merge: visits, chats, notes and tags move to the kept record;
      the duplicate is removed; and it can be undone.
  - Done when: a planted duplicate is found, merged and undone correctly.

### Phase 4: Go live (server and WhatsApp Cloud API)

Nothing in this phase starts before its decisions are taken. The demo keeps working throughout
(B10).

**The goal (2026-12-13).** The owner is building a real application for clinics in India and
the US; the demo is the reference for screens and rules. Order agreed the same day: first the small phase 1 fixes (done: H11–H16; H10
closed; H17 and H18 dropped; H9 moved after B2), then this phase, starting with B1 (D5–D9
are decided).

**Local first (decided 2026-12-13).** The real application is built and run on the
owner's computer first: a local Node server and the local PostgreSQL 16 service (already
installed and running on port 5432). It moves to AWS with the US and India regions only
once it is fully developed. So B2 to B9 are built and checked locally; the AWS, two-region,
key-management, email-sending and BAA parts of ADR-001 wait for production (phase 5).
Incoming WhatsApp messages reach the local server through a `cloudflared` tunnel
(installed).

- [x] **B1** Backend decision record and API contract · S
  - Do: `docs/adr-001-backend.md` covering the stack, entities and tables (every one scoped
    by clinic, D9), endpoints that mirror `ops.js`, auth model (D8), live updates (SSE), how
    demo mode stays, and the two regions (D5, D6): how a clinic is placed in the US or India
    by its WhatsApp number, how staff reach their region's server, and what differs by law
    (HIPAA audit log and message wording; DPDP consent and data requests).
  - Done when: the owner has approved it.
  - Needs: D5, D9
  - Done: 2026-12-13 · `docs/adr-001-backend.md`, approved by the owner: local first, then
    AWS with US and India regions; matches the demo (shared notifications, Clinician =
    Member); every demo write has an endpoint; reports and last/next visit worked out by
    the server.
- [x] **B2** Server skeleton with database and migrations · L
  - Do:
    - Server, database, migrations and a health check.
    - Import a WhatsappPlus backup JSON into staging.
    - Write `.env.example`; no secrets in git.
  - Done when: the server runs locally and in staging, and a backup imports.
  - Needs: D5
  - Done: 2026-12-13 · Locally (staging waits for production, phase 5). `server/`: Fastify
    and `pg` only; `migrations/001_init.sql` (every demo record type, `clinic_id` on each,
    forced row-level security); a migration runner; `import.js` (a demo backup becomes a
    new clinic, region from its number, IDs and links remapped); `GET /api/v1/health`;
    `npm run check` (7 checks on `wpp_test`, all pass). Runs on a private PostgreSQL 16 in
    `.runtime/pgdata`, port 5433, created with the installed binaries so the owner's own
    PostgreSQL (5432) and its admin password are untouched. The demo data is imported:
    480 patients, 6,191 visits, 14 chats.
- [x] **B3** Front-end data layer: demo or live · L
  - Do:
    - Add `src/core/api.js` with two transports: today's store (demo) and HTTP (live), chosen
      in `config.js`.
    - `ops.js` writes through it, with optimistic updates and rollback on error.
  - Done when: the same UI runs on either transport, and a failed write rolls back visibly.
  - Needs: B1, B2
  - Done: 2026-12-13 · Live mode (`vite --mode live`, port 5174): data from `GET /bootstrap`,
    changes sent as one `POST /sync` per edit (changed records only) and checked by the server
    in one transaction; a refused save reloads the server's data and says why. No simulations,
    real time, UUIDs, sending blocked until B5. Demo mode unchanged (238 QA tests pass).
    Shortcuts moved to B3b.
- [x] **B3b** Shared patient editing: field-level saves and an edit lock · L
  - Why: B3 sent whole changed records, so two people working on one patient overwrote each
    other. The owner wants staff to see who is editing a patient before they start typing.
  - Decided with the owner (2026-12-13): lock only the Edit patient form (reading a patient
    or one-click changes never block anyone); take over after 5 minutes. Design:
    `docs/superpowers/specs/2026-12-13-shared-patient-editing-design.md`; plan:
    `docs/superpowers/plans/2026-12-13-shared-patient-editing.md`.
  - Done when: two browsers change different fields of one patient and both stay; a second
    person sees who is editing and can't save; take-over after 5 idle minutes; a closed tab
    frees the lock within 90 s; a new patient can be added in the live app.
  - Done: 2026-12-13 · Saves send only changed fields (`patch`); `edit_locks` table with lock,
    heartbeat and release endpoints; the server refuses detail changes from anyone but the
    lock holder; Edit patient shows "X is editing this patient", Take over, and "took over" /
    "signed out" banners; tags and labels merge (two people tagging keep both); new live patients
    get UUIDs. 24 server checks, two-browser checks; a fresh code review's 4 important findings
    and 2 more fixed.
  - Left for later (small, from the review): a rare lock reply without a name breaks the
    banner; a failed heartbeat forgets recent typing; a hand-made API save of a whole patient
    skips the lock; a patient deleted while its form is open retries quietly (no delete exists
    yet); idle time rounds up to a second early.
- [x] **B3c** Server-side booking rules and a data window · L
  - Why: the server checks roles, types and database rules but not the screens' own rules,
    and bootstrap sends every appointment ever.
  - Do: move the rules in `ops.js` to the server (ADR §5 endpoints: double booking, opening
    hours, consent, the 24-hour window); bootstrap a -30/+90 day window; serve Reports from
    `GET /reports`.
  - Done when: a double booking sent straight to the API is refused; bootstrap size no longer
    grows with years of visits; Reports match the demo's numbers.
  - Needs: B3b. Must be done before staff share the live app.
  - Done: 2026-12-21 · The database refuses double bookings, checked at commit so one save
    may free a slot and fill it. `/sync` refuses new or moved visits outside opening hours,
    on a clinician's day off or over lunch, in the clinic's time zone. Status-only changes
    are never blocked. Bootstrap sends −60/+90 days (60, because the Today trend compares
    30 days with the 30 before) plus each patient's last and next visit and totals in
    `meta`. `GET /appointments?from=&to=|?patient=` loads older visits for the patient page,
    schedule, booking form, Reports and the export. Reports keep their browser sums, so
    there is no `GET /reports`. Consent and the 24-hour window moved to B5. Design and plan:
    `docs/superpowers/specs/2026-12-21-server-booking-rules-design.md` and
    `docs/superpowers/plans/2026-12-21-server-booking-rules.md`. Follow-ups in B3d.
- [ ] **B3d** Follow-ups from the B3c reviews · S
  - Why: small findings the B3c reviews set aside; none blocks sharing the live app.
  - Do:
    - validate `clinic.timezone` against `pg_timezone_names` (a bad zone stops bootstrap
      for the whole clinic);
    - refuse a non-numeric `start` in `/sync`;
    - map `40P01` (two same-slot inserts at once) to the 409;
    - put `push()` wholly inside its `try`;
    - stop a double-click on Export starting two exports;
    - fix the inbox count when another user adds a done visit inside the window;
    - the schedule's stat tiles and the patient page's timeline say they're partial
      while loading or after a failed load;
    - the "bad or foreign changes" self-check asserts its message.
    - Reports' CSV export guards against `data = null` after a failed period load.
  - Done when: each has a check, and the self-check and browser checks pass.
  - Needs: B3c.
- [x] **B4** Staff sign-in and server-side roles · L
  - Do:
    - Sign-in following D8.
    - Sessions in httpOnly cookies; passwords hashed with argon2 if passwords are used.
    - Roles from H6 enforced on the server.
    - An audit log of who did what.
  - Done when: nothing is readable without signing in, and a Member is refused admin actions
    by the server.
  - Needs: D8, B2
  - Done: 2026-12-13 · Email and password sign-in (Argon2id), opaque session token in an
    httpOnly SameSite=Lax cookie (only its hash stored; 12 h idle, 30 days max), 10 tries a
    minute, 15-minute lock after 10 wrong passwords, same-site check on writes, Admin-only
    settings/team/clinicians on the server, consent changes logged with who made them, an
    `audit_log` for sign-ins and saves. `npm run set-password` sets test passwords. Two-factor
    and invites moved to B4b.
- [ ] **B4b** Two-factor, invites and choosing a clinic · M
  - Why: D8 asks for optional two-factor and invites; B4 has neither, and a person on two
    clinics' teams always signs in to the first.
  - Do: TOTP enrolment and check (`otpauth`); invite links that let the person set their own
    password; a clinic switcher; an admin may change a team member's email only when that
    person is on no other clinic's team (else the invite would go to a new address and open
    the other clinic).
  - Done when: an invited person signs up from the link, two-factor is asked when turned on,
    and a shared person's email can't be changed by one clinic.
  - Needs: B4
- [ ] **B5** Send through the WhatsApp Cloud API · M
  - Do:
    - A server endpoint for templates (with components) and free-form messages, the latter
      inside the window only.
    - Store message IDs (`wamid`).
    - Map API errors (re-engagement, rate limits, invalid numbers) to messages staff
      understand.
    - Add the real "Send test message".
  - Done when: a template reaches a test phone, and errors read clearly in the inbox.
  - Needs: D7, B2
- [ ] **B6** Webhook: incoming messages and delivery status · M
  - Do:
    - GET verification (`hub.challenge`).
    - POST with `X-Hub-Signature-256` checked against the app secret.
    - Messages go through the same rules as `receiveMessage` (opt-out, auto-replies).
    - Statuses drive the ticks.
    - Deduplicate by `wamid`.
  - Done when: a reply from a test phone shows in the inbox with the right auto-reply, and
    duplicate deliveries are ignored.
  - Needs: D7, B2
- [ ] **B7** Templates in step with Meta · M
  - Do: create and submit through the Graph API; the status webhook
    (`message_template_status_update`) updates the app; deleting removes it at Meta too.
  - Done when: a submitted template's approval or rejection shows in Campaigns without a
    reload.
  - Needs: D7, B5
- [ ] **B8** Scheduled jobs on the server · M
  - Do: reminders at the send time in the clinic's time zone; nudges; the missed-visit message
    after its grace period; broadcasts; retention clean-up; monthly recalls. Jobs are
    idempotent and safe to retry.
  - Done when: jobs survive a restart without sending twice.
  - Needs: B2
- [ ] **B9** Live updates to every open browser · M
  - Do:
    - Server-sent events for changes, replacing demo patients and the cross-tab storage sync.
    - The server rejects double bookings (`conflicts()` logic).
  - Done when: two browsers see each other's changes within a second, and a conflicting
    booking is refused with a clear message.
  - Needs: B2, B3
- [ ] **B10** Keep the public demo in demo mode · S
  - Do: the gh-pages build always uses the demo transport and says it is a demo; the live
    build never ships demo patients.
  - Done when: both builds are checked side by side.
  - Needs: B3

### Phase 5: Production readiness

- [ ] **R1** Security review · M
  - Do:
    - A threat model.
    - OWASP ASVS level 2 basics.
    - A content security policy.
    - Dependency audit.
    - Secrets in environment variables, rotated.
    - Webhook signature checks tested.
    - Rate limits on sign-in and webhooks.
  - Done when: the findings are fixed or accepted in writing.
  - Needs: B2
- [ ] **R2** Privacy and compliance · L
  - Do:
    - Follow D6.
    - Keep clinical details out of WhatsApp: consider defaulting `hideClinical` to on.
    - Hosting under a business associate agreement if US health data is stored.
    - Encryption at rest and in transit.
    - Access logs.
    - Retention enforced on the server.
    - Consent kept with a timestamp and source.
    - Data export and deletion on a patient's request.
  - Done when: the checklist is signed off by the owner (and their advisor).
  - Needs: D6
- [ ] **R3** Monitoring and alerts · M
  - Do: error tracking, structured logs, uptime checks on the webhook, and alerts when the
    WhatsApp quality rating drops or messages fail in bulk.
  - Done when: a forced error and a stopped webhook both raise an alert.
  - Needs: B2
- [ ] **R4** Backups and a restore drill · S
  - Do: automatic database backups, and a written, tested restore into staging.
  - Done when: a restore drill has been done and timed.
  - Needs: B2
- [ ] **R5** Staging and production · M
  - Do: two environments, deploy through CI with migrations, one-step rollback.
  - Done when: a change goes staging → production and can be rolled back.
  - Needs: D5, B2
- [ ] **R6** Runbook and clinic onboarding guide · M
  - Do:
    - How to rotate tokens, re-verify the webhook, handle a rejected template and recover a
      blocked number.
    - Onboarding: Meta setup, number, templates, import, staff accounts.
  - Done when: someone else can onboard a test clinic from the guide alone.
  - Needs: B5

## 11. Open decisions

The owner decides these; tasks that need one wait until it is marked `[x]` with the answer.

- [ ] **D1** Commit `package-lock.json`?
  - Why it matters: tests and CI need repeatable installs. It has stayed local so far.
  - Recommendation: commit it together with T1.
- [ ] **D2** Test tools
  - Options: Vitest with happy-dom for the rules; Playwright for the browser smoke tests (it
    downloads browsers, about 150 MB).
  - Recommendation: Vitest now; Playwright when CI starts.
  - Playwright part decided 2026-12-13: the owner installed `@playwright/test` 1.66.0 as a
    devDependency, with Chromium, so T2 no longer waits on D2. Still open: Vitest with
    happy-dom for T1.
- [ ] **D3** CI on GitHub Actions
  - The question: run build and tests on every push? And should the public demo deploy
    automatically from `main`?
  - Recommendation: checks yes; deploy stays on request, as today.
- [ ] **D4** Clinic time zone in the demo
  - Options: disable the setting until the server phase, or apply it to every displayed time
    now.
  - Recommendation: disable it now; the server stores UTC and shows clinic time (B8).
- [x] **D5** Server stack and hosting
  - Recommendation: Node 20 with Fastify and PostgreSQL on a managed host that will sign a
    business associate agreement if US health data is stored.
  - Alternatives: Supabase or Neon with Render or Fly; serverless.
  - Decided 2026-12-13: Node with Fastify and PostgreSQL on AWS (signs a BAA; has US and
    Mumbai regions). Two deployments of the same code: US for +1 clinics, India (Mumbai) for
    +91 clinics, each with its own database, so each country's data stays at home.
- [x] **D6** Compliance target
  - The question: is this for US clinics under HIPAA, or another region?
  - It sets hosting, logging, retention and what may appear in WhatsApp. Meta does not sign
    BAAs, so messages must avoid health details.
  - Decided 2026-12-13: both India and the US. A clinic's region follows its WhatsApp number
    (+91 India, +1 US). US clinics follow HIPAA (BAA host, audit log, no health details in
    messages); Indian clinics follow the DPDP Act. Where each region's data lives: see D5.
- [x] **D7** WhatsApp Business setup
  - The question: who owns the Meta Business account, the app, the phone number and the
    permanent (system-user) token? They are needed for B5–B7.
  - Decided 2026-12-13: nothing is set up yet. Build against Meta's test number; a setup
    guide (Business account, developer app, number, system-user token) comes with B5.
- [x] **D8** Staff sign-in
  - Options: email and password with optional two-factor, magic links, or Google/Microsoft
    sign-in.
  - Decided 2026-12-13: email and password with optional two-factor codes; admins invite
    staff by email.
- [x] **D9** One clinic or many
  - It decides whether data is scoped by clinic from the first table.
  - Decided 2026-12-13: many clinics. Every table carries the clinic, each clinic has its own
    staff, patients and WhatsApp number.
- [ ] **D10** More than five clinicians
  - The options: extend the clinician palette to eight colours checked for colour blindness,
    or reuse colours with initials.
- [x] **D11** Commit `clinicDev.md` to the repo?
  - Why it matters: the plan is versioned with the code it describes, and each task's commit
    includes its plan update.
  - The alternative: keep it local like `scripts/` and `.claude/`.
  - Decided 2026-12-10: commit it. Each task's commit includes its plan update.

## 12. Progress log

Newest first. One line per task or session: date, task, what changed, files, commit.

- 2026-12-21 · B3c · Server booking rules and a data window: an exclusion constraint
  refuses double bookings, `/sync` checks opening hours in clinic time, bootstrap sends a
  −60/+90 day window, and older visits load on demand on every screen that needs them. The
  local clinic's time zone was set to Asia/Kolkata (test data). Files:
  `server/migrations/004_booking_rules.sql`, `server/src/booking.js`, `server/src/data.js`,
  `server/src/index.js`, `server/src/selfcheck.js`, `src/core/api.js`, `src/core/store.js`,
  `src/core/select.js`, `src/pages/patient.js`, `src/pages/inbox.js`, `src/pages/settings.js`,
  `src/pages/schedule.js`, `src/pages/reports.js`, `src/ui/forms.js`, `docs/adr-001-backend.md`,
  the design and plan in `docs/superpowers/`. Commits `83c728e`..`0c76e80` on branch `b3c`.
- 2026-12-21 · Ship · B2, B4, B3 and B3b committed as `3b2fa19` (code) and `0b7b27c` (plan),
  pushed with `a082e5a` to main.

- 2026-12-13 · B3b · Shared patient editing: field-level saves, the Edit patient lock with
  take-over, new live patients get UUIDs; B3c added. Files: `server/migrations/003_edit_locks.sql`,
  `server/src/locks.js`, `server/src/data.js`, `server/src/index.js`, `server/src/selfcheck.js`,
  `src/core/api.js`, `src/core/store.js`, `src/core/ops.js`, `src/ui/edit-lock.js`,
  `src/ui/forms.js`, `docs/superpowers/specs/2026-12-13-shared-patient-editing-design.md`,
  `docs/superpowers/plans/2026-12-13-shared-patient-editing.md`.

- 2026-12-13 · B4, B3 · Staff sign-in and the live app: sessions, lockout, audit log,
  server-side roles, bootstrap and save endpoints, live mode on port 5174 with a sign-in
  page; activity names kept on import. Files: `server/migrations/002_auth.sql`,
  `server/src/auth.js`, `server/src/data.js`, `server/src/set-password.js`,
  `server/src/index.js`, `server/src/db.js`, `server/src/import.js`, `server/src/selfcheck.js`,
  `server/package.json`, `src/config.js`, `src/core/api.js`, `src/core/store.js`,
  `src/core/clock.js`, `src/core/activity.js`, `src/core/ops.js`, `src/main.js`,
  `src/pages/signin.js`, `src/pages/settings.js`, `src/ui/shell.js`, `src/styles/pages.css`,
  `vite.config.js`, `.env.live`.

- 2026-12-13 · B2 · Local server and database: schema for all demo data with clinic
  separation, migrations, backup import, health check, self-check. Files: `server/`
  (`package.json`, `.env.example`, `migrations/001_init.sql`, `src/db.js`, `src/migrate.js`,
  `src/import.js`, `src/index.js`, `src/selfcheck.js`), `.gitignore`,
  `docs/adr-001-backend.md`. Local only: `server/.env`, `.runtime/pgdata`.

- 2026-12-13 · B1 · Server design approved (ADR-001). Files: `docs/adr-001-backend.md`,
  `clinicDev.md`.

- 2026-12-13 · Plan · Trimmed with the owner: H10 closed (PERF-04 passes, its known mark
  removed), H17 and H18 dropped, H9 waits for B2. Next: B1. Files: `clinicDev.md`.

- 2026-12-13 · H16 · The 8 /clinicqa tests that failed on closed days now pass on a Sunday.
  Test files only, all local (not committed): `.claude/skills/clinicqa/suites/rules.js`,
  `ops.js`, `schedule.js`.

- 2026-12-13 · H15 · Chart axis labels stay inside the chart: the last one ends at its
  point or column edge (Today's Visits chart and Reports' Visits per week). Files:
  `src/ui/charts.js`.

- 2026-12-13 · H14 · Today's Reminders card: Send and the note sit in a pinned footer, the
  numbers stay in one row on mid-width cards, and the progress bar shows again. Files:
  `src/pages/today.js`, `src/styles/components.css`, `src/styles/pages.css`.

- 2026-12-13 · H13 · To rebook and the planner book the free time they show: the form keeps
  an off-grid suggested time, and a click after a visit that ends mid-slot starts at its end.
  `known: 'H13'` removed from SCH-13 and SCH-19. Files: `src/ui/forms.js`,
  `src/pages/schedule.js`, `src/core/select.js`. Commit `e7214fa`.

- 2026-12-13 · H11 · Another tab's changes (and Reset or Restore) always show without a
  reload: the lookup cache also checks the state object. `known: 'H11'` removed from PER-05.
  Files: `src/core/select.js`. Commit `e7214fa`.

- 2026-12-13 · H12 · Fields the app changes (consent undo, new verify token, copied hours)
  now show the new value after a redraw; typed, unsaved text is still kept. `known: 'H12'`
  removed from PAT-15 and SET-23. Files: `src/core/dom.js`. Commit `d679377`.

- 2026-12-13 · Decisions · The owner is building a real application, not polishing the demo.
  D5 (Node, Fastify, PostgreSQL on AWS, US and Mumbai deployments), D6 (India and US, split by
  WhatsApp number), D7 (nothing set up yet), D8 (email and password with 2FA) and D9 (many
  clinics) decided. Focus moved to phase 4; B1 next. Files: `clinicDev.md`.

- 2026-12-13 · H8 · Accessibility pass: contrast tokens and `.faint` fixed (22 views clean in
  both themes), the Schedule date picker named, `aria-pressed` fixed on Today, a Details
  table for the Visits chart, a polite live region for new messages (`wpp:inbound`), keyboard
  and reduced-motion checks. Rule 13 extended; H18 added for the other accents. `known: 'H8'`
  removed from A11Y-03, A11Y-10, A11Y-11 and TOD-16. Files: `src/styles/base.css`,
  `src/styles/components.css`, `src/styles/pages.css`, `src/pages/today.js`,
  `src/pages/schedule.js`, `src/ui/shell.js`, `src/core/ops.js`. Commit `e7214fa`.

- 2026-12-13 · H7 · Settings › WhatsApp: "Send test message" (a toast) became "Check setup",
  seven real checks with a Fix for each. /clinicqa SET-06 updated. Also fixed the empty
  `aria-checked` (H6 user menu) and `aria-expanded` (Check setup) with `String(…)`, and noted
  that in rule 1. SCH-09 failed once in the full run and passed alone (timing). Files:
  `src/pages/settings.js`, `src/styles/pages.css`, `src/ui/shell.js`. Commit `e7214fa`.

- 2026-12-13 · H6 · Members see Settings read-only (Appearance open) with a note naming the
  admins; "Demo: switch user" in the sidebar user menu; rule 15 in section 5. /clinicqa
  SET-16's second half now checks that a Member can't change the team (a Member can no
  longer reach the last-admin guard). CMP-16 failed once in the full run and passed alone
  (timing). Files:
  `src/core/select.js`, `src/core/ops.js`, `src/ui/shell.js`, `src/pages/settings.js`,
  `src/styles/pages.css`, `src/styles/layout.css`. Commit `e7214fa`.

- 2026-12-13 · H5 · Patients list shows cards on phones (below 640 px) with selection, the
  bulk bar, row menu and empty state working; wider screens unchanged. Files:
  `src/pages/patients.js`, `src/styles/pages.css`.
- 2026-12-13 · H3 · "Keep conversations for" now deletes older messages on load and daily,
  logs it to team activity and shows the last clean-up under the setting. Found H17 (demo
  dates never age, so demo chats still grow). Files: `src/core/ops.js`, `src/main.js`,
  `src/data/seed.js`, `src/pages/settings.js`. Commit `e7214fa`.

- 2026-12-13 · H2 · A full browser storage now shows one lasting warning, linked to
  Settings › Data, until a save works again. Checked with `setItem` stubbed to throw (shown
  on load, once only, survives other toasts, clears and returns). QA: 8 failures that need a
  working day, the same without this change (H16); PERF-04 passed once (H10 stays open).
  Files: `src/core/store.js`, `src/ui/toast.js`, `src/main.js`,
  `src/styles/components.css`. Commit `e7214fa`.

- 2026-12-11 · H1 · Dialogs and drawers close when the page changes: `closeOverlays()` in
  the overlay module, called by the router; an open confirm answers "cancel"; focus moves to
  the new page. Files: `src/ui/overlay.js`, `src/core/router.js`. Commit `9cf4443`.
- 2026-12-11 · QA · `/clinicqa` visual pass (39 of 39 shots with no overflow or console
  errors). Reviewing the screenshots found H14 (Reminders card hides its Send button at
  1000 px) and H15 (Visits chart cuts off its last date label). Files: `clinicDev.md`.
- 2026-12-10 · QA · Added the local `/clinicqa` command (`.claude/skills/clinicqa/`): 209
  tests in 13 suites run in the headless browser, plus screenshots at three widths and in dark
  mode. Its first runs found H11, H12 and H13, added findings to H8 and H10, and the quality
  gate now includes `/clinicqa changed`. Files: `clinicDev.md`.
- 2026-12-10 · P0.9 · Wrote this plan and the `/clinicdev` command
  (`.claude/skills/clinicdev/`: `SKILL.md` and the scripts plan-status, safe-stage, deploy-demo,
  verify-headless, cleanup-headless). D11 decided: the plan is committed; the command stays
  local. Files: `clinicDev.md`. · `73270db`
- 2026-12-10 · P0.8 · Schedule To rebook, CSV run sheet, week booked share · `dac4654`
- 2026-12-10 · P0.7 · Demo patients, auto-replies and opt-out in the inbox · `00a4304`
- 2026-12-10 · P0.6 · Patients list and record · `d9f2a05`
- 2026-12-10 · P0.3–P0.5 · Campaigns, Reports, Settings · `0dc7d4d`
- Earlier · P0.1–P0.2 · Shell, Inbox, Today (`b01efb7`); Schedule (`8442555`); review fixes
  (`1b57227`); first version (`fb1cc44`)
