# ADR-001: The server behind WhatsappPlus Clinic

Status: **proposed**, waiting for the owner's approval (plan task B1).
Date: 2026-12-13. Revised the same day: local first, and matched to the demo.

This is the design the server is built from. Each section says what we will do and why.
It turns the decisions in `clinicDev.md` §11 (D5 to D9) into a build plan, and ends with
the few questions still open. Nothing here is built yet.

**Two stages.** The whole application is built and run on the owner's computer first
(**local**). Only when it is fully developed does it move to AWS (**production**). Each
section says what is built now and what waits; §2 lists the differences in one place.

**The demo is the reference.** The real app does what the demo does, screen for screen,
unless a section says otherwise. The differences are listed in §3.

## 1. Summary

| Topic | Decision |
|---|---|
| Customers | Many clinics in one product. Each clinic has its own staff, patients and WhatsApp number (D9). |
| Countries | India and the US. A clinic belongs to one region, chosen at sign-up from its WhatsApp number: +91 India, +1 US (D6). |
| Server | Node 22 LTS, Fastify, PostgreSQL 16 (D5). |
| Local | One server on the owner's computer, using the PostgreSQL 16 service already installed there. |
| Production (later) | Two deployments of the same code on AWS, each with its own database: US (`us-east-1`) and India (`ap-south-1`, Mumbai). No patient data crosses between them (D5). |
| Staff sign-in | Email and password, optional two-factor codes (an admin can require them), invites by email (D8). |
| WhatsApp | Meta's WhatsApp Cloud API. Nothing is set up yet; we start with Meta's test number (D7). |
| Front end | The existing app. It gets a second data source (the server) next to today's browser storage; the public demo keeps the browser one (B3, B10). |

## 2. Local now, production later

| Part | Local (now) | Production (later, phase 5) |
|---|---|---|
| Server | `node server/` on the owner's computer, next to Vite | ECS Fargate behind a load balancer |
| Database | The local PostgreSQL 16 service, one database `wpp` | RDS PostgreSQL, Multi-AZ, one per region |
| Regions | One server. Each clinic still stores its `region` (`us` or `in`), so nothing changes when they split. | Two deployments, `us.<domain>` and `in.<domain>`, with their own databases and keys |
| Secrets | A local `server/.env` file, never committed; `.env.example` lists the names | AWS Secrets Manager and KMS |
| Emails (invites, sign-in) | Printed in the server's console | Amazon SES |
| Incoming WhatsApp | Meta's webhook reaches the local server through a `cloudflared` tunnel (already installed) | The region's public address |
| Backups | The database's own dump, by hand | Daily snapshots and point-in-time recovery (R4) |
| Monitoring | The server's log | CloudWatch alerts (R3) |
| Legal | **No real patient data on the local computer.** Only demo data, and test phones for WhatsApp. | HIPAA and DPDP measures in §9 |

The code is the same in both. Only configuration changes, so nothing built locally is
thrown away.

## 3. Matching the demo

The real app keeps the demo's behaviour, including these choices that were open:

- **Notifications are shared by the clinic**, as in the demo: one list, and marking one
  read marks it read for everyone.
- **The Clinician role can do what a Member can**, as in the demo. Only Admins change
  settings and the team (H6). Limiting clinicians to their own patients would be a new
  feature and a separate decision.
- **Staff and clinicians stay two lists**, as in the demo: a staff account can be linked to
  the clinician whose calendar it is (`clinicians.user_id`), but a clinician can exist
  without signing in.

What the real app adds, because a real clinic needs it (new screens, none in the demo yet):
sign-in with the country choice, two-factor codes, accepting an invite, the list of
signed-in devices, and a patient's data export and erase.

What stays demo-only: the demo clock, demo patients writing in, the user switcher (H6),
"Reset demo data", and moving dates forward each day (`shift()`).

## 4. The data

One PostgreSQL database. **Every table that holds clinic data has a `clinic_id`**, and
every query filters on it. PostgreSQL row-level security enforces the same rule a second
time, so a missing filter can't leak another clinic's data. All times are stored in UTC;
each clinic's time zone is used to show times and to run its jobs, which settles H4.

| Table | Holds | Comes from (demo) |
|---|---|---|
| `clinics` | Name, address, region, time zone, slot length, opening hours; settings as JSON: reminders, auto-replies, saved replies, privacy | `clinic`, `reminders`, `autoReplies`, `savedReplies`, `privacy` |
| `whatsapp_accounts` | Connected or not, business account ID, phone number ID, display name, quality, webhook fields, go-live checklist, verify token; the access token encrypted | `whatsapp` |
| `users` | Staff: email, password hash, two-factor secret (encrypted), name, job title | `team` |
| `memberships` | A user's access to a clinic (Admin, Member or Clinician) and status (invited or active) | `team[].access`, `team[].status` |
| `invites` | Pending invites: email, role, expiry, a single-use token (stored hashed) | Settings › Team |
| `sessions` | Signed-in sessions: hashed token, user, expiry, last seen, device | none |
| `clinicians` | Name, short name, role (their specialty), room, working days, colour, linked user (optional) | `clinicians` |
| `patients` | Name, phone, email, language, city, usual clinician, consent, tags, allergies, conditions, last check-up | `patients` |
| `consent_events` | Every consent change: who, when, how (form, STOP word, staff) | `consentAt` today |
| `patient_notes` | Notes on a patient | `patients[].notes` |
| `appointments` | Start, length, type, reason, status, source, check-in, call-in and finish times; reminder state; missed-visit message sent | `appointments` |
| `conversations` | Per patient: status, assignee, labels, pinned, unread, last inbound time | `conversations` |
| `messages` | Direction (in, out, note), text, template, buttons, automatic or not, Meta message ID (`wamid`, unique), delivery status, author | `conversations[].messages` |
| `templates` | Name, category, language, body, variables, buttons, Meta status, rejection reason | `templates` |
| `broadcasts`, `broadcast_recipients` | A broadcast, its audience and schedule, and the delivery status per patient | `broadcasts` |
| `notifications` | Per clinic: text, link, icon, read or not | `notifications` |
| `activity` | The team activity feed, as today | `activity` |
| `audit_log` | Who read or changed what, append-only; separate from `activity` because it also records reads (§9) | none |
| `webhook_events` | Raw incoming Meta events, kept 30 days, unique on Meta's ID so a repeat is ignored | none |
| `jobs` | Scheduled work (§7) | the demo's timers |

Migrations are numbered SQL files, run when the server starts locally and on deploy later.
A WhatsappPlus backup JSON imports into a new clinic (B2), so the local app starts with the
demo's data and a clinic that tried the demo can keep its set-up.

The appearance (theme, accent, density) and Today's card layout stay in the browser, per
person and device, as in the demo.

## 5. The API

JSON over HTTPS under `/api/v1`. The endpoints cover every write the demo makes: the
functions in `src/core/ops.js`, plus the writes made directly by Settings, the
appointment and invite forms, and the notification menu. The server repeats every rule
the app checks (clashing bookings, opening hours, consent, the 24-hour window) and has the
last word.

**Built first (B3, a stepping stone).** The live app saves through two endpoints:
`GET /bootstrap` (everything, in the demo's shape) and `POST /sync` (the records that changed,
removals and changed settings, applied in one transaction). The server checks the session,
roles (Admin-only settings, team and clinicians), types, database rules and clinic separation,
and logs consent changes and every save. It doesn't yet repeat the screens' own rules, and a
changed record carries only its changed fields (`patch`, B3b). The Edit patient form holds a
per-patient edit lock (`/patients/:id/lock`, B3b). B3c replaces the rest with the endpoints below.

| Area | Endpoints | Replaces in the demo |
|---|---|---|
| Start-up | `GET /session`, `GET /bootstrap` | loading the browser store |
| Patients | `POST /patients`, `PATCH /patients/:id`, `POST /patients/:id/consent`, `POST /patients/:id/tags`, `POST /patients/:id/notes`, `GET /patients/:id` (full record and history) | `savePatient`, `setConsent`, `setTag`, `addPatientNote` |
| Visits | `POST /appointments`, `PATCH /appointments/:id`, `POST /appointments/:id/status`, `GET /appointments?from=&to=` (at most 400 days per request), `GET /appointments?patient=` | `saveAppointment`, `setApptStatus`, `conflicts`, `restoreConflict` |
| Reminders | `GET /reminders/pending?day=`, `POST /reminders/send`, `POST /appointments/:id/reminder`, `POST /reminders/nudge` | `pendingReminders`, `sendReminders`, `sendReminderFor`, `sendNudges` |
| Inbox | `GET /conversations`, `GET /conversations/:id/messages`, `POST /conversations/:id/messages`, `POST /conversations/:id/template`, `POST /conversations/:id/notes`, `PATCH /conversations/:id`, `POST /conversations/:id/read` | `sendMessage`, `sendTemplateTo`, `addConvNote`, `patchConversation`, `markRead`, `ensureConversation` |
| Templates | `POST /templates`, `POST /templates/:id/resubmit`, `DELETE /templates/:id` | `submitTemplate`, `resubmitTemplate`, `deleteTemplate` |
| Broadcasts | `POST /broadcasts`, `PATCH /broadcasts/:id`, `POST /broadcasts/:id/duplicate`, `POST /broadcasts/:id/send`, `POST /broadcasts/:id/unschedule`, `DELETE /broadcasts/:id` | `saveBroadcast`, `duplicateBroadcast`, `sendBroadcast`, `unscheduleBroadcast`, `deleteBroadcast`, `resumeDelivery` |
| Reports | None of its own: the page loads its period's visits with `GET /appointments?from=&to=` and works the sums out in the browser | the sums in `src/pages/reports.js`, with the same code as the demo, so the numbers can't drift |
| Clinic settings | `PATCH /clinic` (details, hours, slot length), `PATCH /clinic/settings` (reminders, auto-replies and their rules, saved replies, privacy) | the Settings handlers |
| WhatsApp connection | `POST /whatsapp/connect`, `POST /whatsapp/disconnect`, `POST /whatsapp/verify-token`, `PATCH /whatsapp` (webhook fields, checklist) | Settings › WhatsApp and the Connect form |
| Team | `POST /invites`, `PATCH /members/:id`, `DELETE /members/:id`, `PATCH /clinicians/:id` (room, working days, colour) | the invite form and Settings › Team |
| Notifications | `POST /notifications/:id/read`, `POST /notifications/read-all` | the bell menu |
| Data | `GET /export` (the clinic's backup JSON), `GET /export/:kind.csv`, `POST /import` (only into a clinic with no patients yet) | Settings › Data |
| WhatsApp webhook | `GET` and `POST /webhooks/whatsapp` (no session; Meta's signature instead) | `receiveMessage`, `onMessageRead` |
| Live updates | `GET /events` (§6) | the cross-tab storage sync |

The server refuses a double booking (409) and a new or moved visit outside the clinic's opening hours (400, `Refused`), checked in the clinic's time zone.

**What the app loads.** Today the browser holds everything. A real clinic has years of
data, so `GET /bootstrap` returns the working set:

- clinic settings, staff, clinicians, templates and broadcasts;
- all patients, with the list fields plus their **last and next visit** worked out by the
  server, so the Patients list, its sort and its CSV stay right without every old visit;
- visits from 30 days back to 90 days ahead (Today, the Schedule, To rebook, reminders and
  recalls use only these);
- open conversations with their last 50 messages, and the notifications.

Reports load their period's visits with `GET /appointments?from=&to=` and work the sums out
in the browser, with the same code as the demo, so the numbers can't drift. If loading a
12-week report proves slow, server-side sums can become a later task. A patient's full record, older visits and older messages load
when a page asks for them. The read helpers in `select.js` keep working on this partial
copy; that is the main front-end change in B3.

**Undo.** The app offers Undo on many actions. On the server an undo is a normal request
that puts back the previous values, and it's refused if someone else changed the record
since (the same rule `restoreConflict` follows today).

**Settings › Data.** Backup downloads the clinic's data as JSON, and the CSV exports stay.
Restore only fills a clinic that has no patients yet, because overwriting a live clinic's
records would lose other people's work. "Reset demo data" exists only in the demo.

**Errors.** Every error has a code and a sentence staff understand, for example
`{ "code": "slot_taken", "message": "Dr. Nair already has a visit at 9:40." }`. The app
shows the sentence and rolls back what it showed early (B3).

## 6. Live updates

The front desk needs to see new messages and bookings without reloading. The server keeps
one Server-Sent Events stream per signed-in tab (`GET /events`), scoped to the clinic. A
change is sent as a small event (`appointment.updated` with its ID and new values). When
there is more than one server process (production), PostgreSQL `LISTEN/NOTIFY` carries each
event to all of them. Server-Sent Events are plain HTTP and need no extra set-up on AWS
load balancers.

## 7. Scheduled jobs

Reminders, nudges, the missed-visit message, scheduled broadcasts, the chat clean-up (H3)
and monthly recalls run on the server, at each clinic's local time. Jobs live in the `jobs`
table and run through `pg-boss`, a job queue that uses PostgreSQL, so no separate queue
service is needed locally or in production. Every job is safe to run twice: it records what
it sent, keyed by visit and kind, and skips anything already recorded. A restart or a
retry never sends a patient two reminders (B8).

## 8. Sign-in and roles

- Passwords are hashed with Argon2id. Sign-in is rate-limited per account and per address,
  and the account locks for 15 minutes after 10 failures.
- Two-factor codes use an authenticator app (TOTP, RFC 6238), with 10 single-use backup
  codes. An Admin can require two-factor for the whole clinic; we recommend it for US
  clinics.
- A session is an opaque random token in an `httpOnly`, `Secure`, `SameSite=Lax` cookie,
  stored hashed in `sessions`. It ends after 12 hours idle and 30 days at most. Staff can
  see their sessions and sign out of the others.
- Writes are also checked against the request's `Origin`, which with `SameSite` cookies
  stops cross-site request forgery.
- Invites are links that work once and expire after 7 days. Locally the link is printed in
  the server's console instead of emailed.
- Roles are enforced on the server for every request. Admin: everything, including
  settings and the team. Member and Clinician: daily work, Settings read-only (as the demo
  does since H6). The app's buttons follow the same rules, but the server is what stops a
  request.

## 9. What the law asks (production)

None of this applies to the local computer as long as it holds only demo data and test
phones. It is built in as the parts are made, and checked before the first clinic goes live.

**Both regions.**
- Encryption: HTTPS everywhere; database, backups and files encrypted at rest with keys per
  region; WhatsApp tokens and two-factor secrets encrypted again in the application.
- Patient consent is recorded with time, source and who changed it (`consent_events`), and
  WhatsApp opt-in is checked before every send, as the demo does now.
- Retention: each clinic's "Keep conversations for" setting runs as a job.
- **No clinical details in WhatsApp messages.** Meta doesn't sign a BAA, and messages are
  stored outside the region. Templates may say a visit's day, time and clinic, never the
  reason, diagnosis, results or medicines. The template editor will warn on this.
- Backups: daily automated snapshots kept 35 days, plus point-in-time recovery; a restore
  is tested before go-live (R4).

**US clinics (HIPAA).**
- AWS BAA signed for the account, and only HIPAA-eligible AWS services used (all those
  in §2 are).
- `audit_log` records every opening of a patient record and every export, kept 6 years.
- Each clinic signs our BAA before going live, because we are their business associate.
- Two-factor recommended.

**Indian clinics (DPDP Act 2023).**
- Consent records say what the patient agreed to (appointment messages, broadcasts) and
  can be withdrawn as easily as given (the STOP word, or staff on the record).
- A patient can ask to see, correct or erase their data: an export and an erase action on
  the patient record, done by an Admin and written to `audit_log`.
- A breach is reported to the Data Protection Board and the people affected; the runbook
  (R6) says how.
- Each clinic names a contact for patients' complaints, shown in its privacy notice.

**Two regions.** Each region has its own address (`us.<domain>`, `in.<domain>`); the invite
email links to the right one, and the sign-in page says which country it serves. A shared
sign-in page would need a global list of staff emails, which is personal data crossing
borders. A clinic's region never changes, because moving it would move patients' data
across a border. Meta's webhook needs a callback per region: Meta's per-account callback
override, or one Meta app per region (checked in B6).

This section is our reading, not legal advice. R2 reviews it with a lawyer before the
first clinic goes live.

## 10. Demo mode stays

The public demo on GitHub Pages keeps running entirely in the browser, with demo patients,
and never talks to a server. The real app never includes demo patients. `src/core/api.js`
chooses the data source from the build settings, and both are checked side by side (B10).

## 11. What B2 will add to the project

New dependencies, approved with this design; each is added by the task that needs it.
Migrations need no package: numbered SQL files and a 30-line runner (`server/src/migrate.js`).

| Package | Why |
|---|---|
| `fastify` (B2), `@fastify/cookie`, `@fastify/rate-limit` (B4) | The server, cookies, sign-in rate limits |
| `pg` (B2) | PostgreSQL client |
| `argon2` (B4) | Password hashing |
| `otpauth` (B4) | Two-factor codes |
| `pg-boss` (B8) | Scheduled jobs in PostgreSQL |

The server lives in `server/` in this repository, so the front end and server change
together. It uses the PostgreSQL 16 service already on the owner's computer; the owner
puts the database password in `server/.env` (never committed).

## 12. Not decided here

1. **Limiting the Clinician role** to their own schedule and patients: not in the demo, so
   not built. A separate decision if clinics ask for it.
2. **The product's domain name** and **whose AWS account** production runs in (who signs
   the AWS BAA). Needed before production, not before.
3. **Other countries later.** The design allows a third region; nothing is built for it.
4. D1 to D3 in the plan (lock file, test tools, CI), which come up again in B2.

## 13. What this changes in the plan

- B2 to B9 are built and checked locally; the production column of §2 is phase 5.
- H4 (clinic time zone) is settled by §4: times stored in UTC, shown in the clinic's zone.
- B2 builds §4 and §11, B3 §5, B4 §8, B5 to B7 the WhatsApp parts, B8 §7, B9 §6, B10 §10.
