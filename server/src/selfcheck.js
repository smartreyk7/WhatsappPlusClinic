// Self-check for B2, B4 and B3c: empties the TEST database, migrates it, imports a demo backup twice
// and checks counts, clinic separation, sign-in, roles, saving, booking rules and the health endpoint.
// Never touches DATABASE_URL.
// Usage: npm run check -- [backup.json]   (default: ../.runtime/demo-backup.json)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { connect, inClinic } from './db.js';
import { migrate } from './migrate.js';
import { importBackup, regionOf } from './import.js';
import { buildApp } from './index.js';
import { hashPassword } from './auth.js';
import { snapshot, changes } from '../../src/core/api.js';

process.env.NODE_ENV = 'test';
const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is not set (see server/.env.example).');
assert.notEqual(url, process.env.DATABASE_URL, 'TEST_DATABASE_URL must not be the main database');
const file = process.argv[2] || new URL('../../.runtime/demo-backup.json', import.meta.url);
const backup = JSON.parse(await readFile(file, 'utf8'));
const pool = connect(url);
const results = [];
const check = async (name, fn) => {
  await fn();
  results.push(name);
};

try {
  // A clean test database.
  const { rows } = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
  for (const r of rows) await pool.query(`DROP TABLE IF EXISTS "${r.tablename}" CASCADE`);

  await check('migrations run once', async () => {
    const first = await migrate(pool);
    assert.equal(first.ran.length, first.total);
    assert.equal((await migrate(pool)).ran.length, 0);
  });

  await check('regions follow the number', async () => {
    assert.equal(regionOf('+1 (503) 555-0142'), 'us');
    assert.equal(regionOf('+91 98765 43210'), 'in');
    assert.throws(() => regionOf('+44 20 7946 0000'));
  });

  // The backup's clinic says America/Los_Angeles, but its visit times were made on India time.
  const kolkata = { ...backup, clinic: { ...backup.clinic, timezone: 'Asia/Kolkata' } };
  const a = await importBackup(pool, kolkata);
  const b = await importBackup(pool, kolkata);
  const DAY = 86400000;
  // The same weekday and clock time, a whole number of weeks on and 120+ days ahead: later than every visit in the backup, so no overlap and not "already passed".
  const later = (t) => t + Math.ceil((Date.now() + 120 * DAY - t) / (7 * DAY)) * 7 * DAY;
  const count = (clinicId, table) => inClinic(pool, clinicId, async (db) => (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n);

  await check('every record is imported', async () => {
    const tables = { clinicians: 'clinicians', patients: 'patients', appointments: 'appointments', conversations: 'conversations', messages: 'messages', templates: 'templates', broadcasts: 'broadcasts', notifications: 'notifications', activity: 'activity', team: 'memberships' };
    for (const [k, t] of Object.entries(tables)) assert.equal(await count(a.clinicId, t), a.counts[k], `${t} in clinic A`);
  });

  await check('each clinic sees only its own data', async () => {
    assert.equal(await count(b.clinicId, 'patients'), backup.patients.length, 'clinic B has its own copy');
    assert.equal(await count(randomUUID(), 'patients'), 0, 'an unknown clinic sees nothing');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM patients')).rows[0].n, 0, 'no clinic set: nothing');
    await assert.rejects(
      inClinic(pool, a.clinicId, (db) => db.query("INSERT INTO notifications (clinic_id, at, text) VALUES ($1, now(), 'x')", [b.clinicId])),
      /row-level security/,
      'clinic A cannot write into clinic B',
    );
  });

  await check('staff are shared, not copied, between clinics', async () => {
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n, backup.team.length);
  });

  await check('values and links survive the import', async () => {
    const first = [...backup.appointments].sort((x, y) => x.start - y.start)[0];
    await inClinic(pool, a.clinicId, async (db) => {
      const r = (await db.query('SELECT min(start_at) AS t FROM appointments')).rows[0];
      assert.equal(r.t.getTime(), first.start, 'earliest visit time');
      const c = (await db.query("SELECT region, settings->'reminders'->>'templateId' AS tpl FROM clinics WHERE id = $1", [a.clinicId])).rows[0];
      assert.equal(c.region, 'us');
      assert.ok((await db.query('SELECT 1 FROM templates WHERE id = $1', [c.tpl])).rowCount, 'the reminder template points at an imported template');
      const stale = (await db.query("SELECT href FROM notifications WHERE href ~ '#/(inbox|patients)/' AND NOT href ~ '[0-9a-f]{8}-[0-9a-f]{4}-'")).rows;
      assert.deepEqual(stale, [], 'notification links use the new IDs');
    });
  });

  await check('the health endpoint answers', async () => {
    const app = buildApp(pool);
    const res = await app.inject('/api/v1/health');
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().ok, true);
    await app.close();
  });

  // ---- Sign-in, roles and saving (B4, B3) ----
  const app = buildApp(pool);
  const admin = backup.team.find((u) => u.access === 'Admin' && u.status === 'active');
  const member = backup.team.find((u) => u.access === 'Member' && u.status === 'active');
  const clinician = backup.team.find((u) => u.access === 'Clinician' && u.status === 'active');
  const pw = 'check-password-123';
  for (const u of [admin, member, clinician]) await pool.query('UPDATE users SET password_hash = $2 WHERE lower(email) = lower($1)', [u.email, await hashPassword(pw)]);
  const login = (email, password) => app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });
  const cookieOf = (res) => `wpp_session=${res.cookies.find((c) => c.name === 'wpp_session').value}`;
  const as = (cookie) => ({
    get: (url) => app.inject({ url, headers: { cookie } }),
    sync: (payload, headers = {}) => app.inject({ method: 'POST', url: '/api/v1/sync', payload, headers: { cookie, ...headers } }),
    lock: (id, takeover = false) => app.inject({ method: 'POST', url: `/api/v1/patients/${id}/lock`, payload: { takeover }, headers: { cookie } }),
    beat: (id, active = true) => app.inject({ method: 'POST', url: `/api/v1/patients/${id}/lock/beat`, payload: { active }, headers: { cookie } }),
    unlock: (id) => app.inject({ method: 'DELETE', url: `/api/v1/patients/${id}/lock`, headers: { cookie } }),
  });
  let A, M, C, state;

  await check('nothing is readable without signing in', async () => {
    assert.equal((await app.inject('/api/v1/bootstrap')).statusCode, 401);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/sync', payload: {} })).statusCode, 401);
    assert.equal((await login(admin.email, 'wrong password')).statusCode, 401);
    assert.equal((await login('nobody@example.com', pw)).statusCode, 401);
    assert.ok((await pool.query("SELECT 1 FROM audit_log WHERE action = 'sign_in_failed'")).rowCount, 'failed sign-ins are logged');
  });

  await check('signing in gives an httpOnly session cookie', async () => {
    const res = await login(admin.email.toUpperCase(), pw);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().access, 'Admin');
    const c = res.cookies.find((x) => x.name === 'wpp_session');
    assert.ok(c.httpOnly && c.sameSite === 'Lax', 'httpOnly, SameSite=Lax');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM sessions WHERE token_hash = $1', [c.value])).rows[0].n, 0, 'the token itself is not stored');
    A = as(cookieOf(res));
    M = as(cookieOf(await login(member.email, pw)));
    C = as(cookieOf(await login(clinician.email, pw)));
    assert.equal((await M.get('/api/v1/session')).json().access, 'Member');
  });

  await check('bootstrap returns the data in the screens\' shape', async () => {
    const res = await A.get('/api/v1/bootstrap');
    assert.equal(res.statusCode, 200);
    state = res.json();
    for (const k of ['patients', 'appointments', 'conversations', 'templates', 'broadcasts', 'team', 'clinicians']) assert.equal(state[k].length, backup[k].length, k);
    const keys = (o) => Object.keys(o).sort().join();
    const p0 = backup.patients.find((p) => p.notes?.length);
    const p1 = state.patients.find((p) => p.first === p0.first && p.last === p0.last && p.phone === p0.phone);
    assert.equal(keys(p1), keys(p0), 'a patient has the same fields');
    assert.equal(p1.dob, p0.dob, 'birthday');
    assert.equal(p1.notes.length, p0.notes.length, 'notes');
    const a0 = backup.appointments.find((x) => x.reminder);
    const a1 = state.appointments.find((x) => x.start === a0.start && x.type === a0.type && x.dur === a0.dur && x.status === a0.status);
    assert.deepEqual(a1.reminder, a0.reminder, 'reminder');
    assert.equal(state.conversations.reduce((n, c) => n + c.messages.length, 0), a.counts.messages, 'messages');
    assert.equal(state.activity[0].p, [...backup.activity].sort((x, y) => y.at - x.at)[0].p, 'activity keeps the name');
    assert.equal(state.meta.userId, state.team.find((u) => u.email === admin.email).id);
  });

  await check('saving changes round-trips and logs consent', async () => {
    const p = { ...state.patients.find((x) => x.consent !== 'opted_out'), consent: 'opted_out', consentAt: Date.now() };
    const gone = state.appointments[0];
    const added = { ...gone, id: randomUUID(), start: later(gone.start), reminder: null };
    const res = await M.sync({ upsert: { patients: [p], appointments: [added] }, remove: { appointments: [gone.id] } });
    assert.equal(res.statusCode, 200, res.body);
    const next = (await M.get('/api/v1/bootstrap')).json();
    assert.equal(next.patients.find((x) => x.id === p.id).consent, 'opted_out');
    assert.ok(next.appointments.some((x) => x.id === added.id) && !next.appointments.some((x) => x.id === gone.id), 'added and removed');
    const ev = (await inClinic(pool, a.clinicId, (db) => db.query("SELECT by_user FROM consent_events WHERE patient_id = $1 AND source = 'staff'", [p.id]))).rows;
    assert.equal(ev.length, 1, 'one consent event');
    assert.ok((await pool.query("SELECT 1 FROM audit_log WHERE action = 'save' AND user_id = $1", [ev[0].by_user])).rowCount, 'the save is audited');
  });

  await check('a member is refused admin changes', async () => {
    assert.equal((await M.sync({ settings: { clinic: { ...state.clinic, name: 'Taken over' } } })).statusCode, 403);
    assert.equal((await M.sync({ upsert: { team: [{ ...state.team[0], access: 'Member' }] } })).statusCode, 403);
    assert.equal((await A.sync({ settings: { clinic: { ...state.clinic, name: 'Riverbend Clinic' } } })).statusCode, 200);
    assert.equal((await A.get('/api/v1/bootstrap')).json().clinic.name, 'Riverbend Clinic');
  });

  await check('two people changing one patient keep both changes', async () => {
    const p = state.patients[5];
    const r1 = await A.sync({ patch: { patients: [{ id: p.id, city: 'Salem' }] } });
    assert.equal(r1.statusCode, 200, r1.body);
    const r2 = await M.sync({ patch: { patients: [{ id: p.id, email: 'new@example.com' }] } });
    assert.equal(r2.statusCode, 200, r2.body);
    const after = (await A.get('/api/v1/bootstrap')).json().patients.find((x) => x.id === p.id);
    assert.equal(after.city, 'Salem');
    assert.equal(after.email, 'new@example.com');
    assert.equal(after.first, p.first, 'untouched fields stay');
  });

  await check('two people tagging one patient keep both tags', async () => {
    const p = state.patients[9];
    const start = (await A.get('/api/v1/bootstrap')).json().patients.find((x) => x.id === p.id).tags;
    assert.equal((await A.sync({ patch: { patients: [{ id: p.id, tags: { add: ['vip'], remove: [] } }] } })).statusCode, 200);
    assert.equal((await M.sync({ patch: { patients: [{ id: p.id, tags: { add: ['follow_up'], remove: start.slice(0, 1) } }] } })).statusCode, 200);
    const tags = (await A.get('/api/v1/bootstrap')).json().patients.find((x) => x.id === p.id).tags;
    assert.deepEqual(tags, [...start.slice(1), 'vip', 'follow_up']);
  });

  await check('patch on a removed record', async () => {
    const gone = state.appointments[3];
    assert.equal((await A.sync({ remove: { appointments: [gone.id] } })).statusCode, 200);
    const res = await M.sync({ patch: { appointments: [{ id: gone.id, status: 'arrived' }] } });
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().message, 'That record was removed by someone else.');
  });

  // ---- The edit lock (B3b) ----
  const locked = state.patients[7];
  const ageLock = (col, mins) => inClinic(pool, a.clinicId, (db) => db.query(`UPDATE edit_locks SET ${col} = now() - interval '${mins} minutes' WHERE patient_id = $1`, [locked.id]));

  await check('the edit lock', async () => {
    const r = await A.lock(locked.id);
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().held, true);
    assert.equal(r.json().patient.id, locked.id, 'the patient as the server holds it');
    assert.ok(Array.isArray(r.json().patient.notes), 'with its notes');
    assert.equal((await A.lock(locked.id)).statusCode, 200, 'my own lock again');
    const blocked = await M.lock(locked.id);
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().by.name, admin.name);
    assert.equal(blocked.json().canTakeOver, false);
    const refused = await M.sync({ patch: { patients: [{ id: locked.id, first: 'X' }] } });
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().message, `${admin.name} is editing this patient now.`);
    assert.equal((await M.sync({ patch: { patients: [{ id: locked.id, tags: ['vip'] }] } })).statusCode, 200, 'tags never need the lock');
  });

  await check('take-over after 5 idle minutes', async () => {
    await ageLock('active_at', 6);
    const offer = await M.lock(locked.id);
    assert.equal(offer.statusCode, 409);
    assert.equal(offer.json().canTakeOver, true);
    assert.equal((await M.lock(locked.id, true)).statusCode, 200);
    const lost = await A.beat(locked.id);
    assert.equal(lost.statusCode, 409);
    assert.equal(lost.json().takenBy.name, member.name);
    assert.equal((await A.sync({ patch: { patients: [{ id: locked.id, first: 'Late' }] } })).json().message, `${member.name} is editing this patient now.`);
    assert.equal((await M.sync({ patch: { patients: [{ id: locked.id, first: 'Taken' }] } })).statusCode, 200);
  });

  await check('take-over is atomic', async () => {
    await ageLock('active_at', 6);
    const codes = (await Promise.all([A.lock(locked.id, true), C.lock(locked.id, true)])).map((r) => r.statusCode).sort();
    assert.deepEqual(codes, [200, 409]);
  });

  await check('a closed tab frees the lock', async () => {
    await ageLock('seen_at', 2);
    assert.equal((await M.lock(locked.id)).statusCode, 200, 'no take-over needed');
  });

  await check('letting go', async () => {
    assert.equal((await M.unlock(locked.id)).statusCode, 200);
    assert.equal((await A.lock(locked.id)).statusCode, 200);
    assert.equal((await A.unlock(locked.id)).statusCode, 200);
  });

  await check('bad or foreign changes save nothing', async () => {
    const theirs = await inClinic(pool, b.clinicId, async (db) => (await db.query('SELECT id FROM patients LIMIT 1')).rows[0].id);
    const p = { ...state.patients[0], id: theirs, first: 'Hijacked' };
    assert.equal((await A.sync({ upsert: { patients: [p] } })).statusCode, 403, "another clinic's patient");
    const bad = { ...state.appointments[1], start: later(state.appointments[1].start), status: 'teleported' };
    const ok = { ...state.patients[1], first: 'Changed' };
    assert.equal((await A.sync({ upsert: { patients: [ok], appointments: [bad] } })).statusCode, 400, 'a broken rule');
    const after = (await A.get('/api/v1/bootstrap')).json();
    assert.notEqual(after.patients.find((x) => x.id === ok.id).first, 'Changed', 'all or nothing');
    assert.equal((await A.sync({ upsert: { patients: [ok] } }, { origin: 'https://evil.example' })).statusCode, 403, 'another site');
    assert.equal((await A.sync({ upsert: { patients: [ok] } }, { origin: 'null' })).statusCode, 403, 'a blank origin');
    const admins = after.team.filter((u) => u.access === 'Admin').map((u) => ({ ...u, access: 'Member' }));
    assert.equal((await A.sync({ upsert: { team: admins } })).statusCode, 400, 'the last admin stays');
  });

  await check('signing out ends the session', async () => {
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie: (await login(admin.email, pw)).headers['set-cookie'].split(';')[0] } })).statusCode, 200);
    assert.equal((await M.get('/api/v1/session')).statusCode, 200, 'other sessions stay');
  });

  await check('ten wrong passwords lock the account', async () => {
    const fresh = buildApp(pool); // its own rate limit
    for (let i = 0; i < 10; i++) await fresh.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: member.email, password: 'nope' } });
    assert.ok((await pool.query('SELECT locked_until > now() AS locked FROM users WHERE lower(email) = lower($1)', [member.email])).rows[0].locked);
    const res = await buildApp(pool).inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: member.email, password: pw } });
    assert.equal(res.statusCode, 429, 'even the right password waits');
    await pool.query("UPDATE users SET locked_until = now() - interval '1 minute' WHERE lower(email) = lower($1)", [member.email]);
    await buildApp(pool).inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: member.email, password: 'one typo' } });
    assert.equal((await pool.query('SELECT locked_until FROM users WHERE lower(email) = lower($1)', [member.email])).rows[0].locked_until, null, 'one typo after a lock ends does not lock again');
    await fresh.close();
  });

  await check('the screens send only what changed', async () => {
    const s = { team: [], clinicians: [], templates: [], patients: [{ id: 'p1', first: 'A', notes: [] }, { id: 'p2', first: 'B', tags: ['new'] }], appointments: [{ id: 'a1' }], conversations: [], broadcasts: [], notifications: [], activity: [],
      clinic: { name: 'X' }, whatsapp: {}, reminders: {}, autoReplies: {}, privacy: {}, savedReplies: [] };
    const prev = snapshot(s);
    assert.equal(changes(prev, snapshot(s), s), null, 'nothing changed: nothing sent');
    s.patients[0].first = 'Ann';
    s.patients[0].notes.push({ id: 'n1', text: 'x' });
    s.patients[1].first = 'Bea';
    s.patients[1].tags = ['vip'];
    s.patients.push({ id: 'p3', first: 'C' });
    s.appointments = [];
    s.clinic.name = 'Y';
    assert.deepEqual(changes(prev, snapshot(s), s), {
      upsert: { patients: [{ id: 'p3', first: 'C' }] },
      patch: { patients: [{ id: 'p1', first: 'Ann', notes: [{ id: 'n1', text: 'x' }] }, { id: 'p2', first: 'Bea', tags: { add: ['vip'], remove: ['new'] } }] },
      remove: { appointments: ['a1'] },
      settings: { clinic: { name: 'Y' } },
    });
  });

  // ---- Booking rules (B3c) ----
  const doc = state.clinicians[0];
  const IST = 330 * 60000;
  /** The clinic's midnight (India time) of the first weekday `dow` (0 = Sunday) on or after `from`. */
  const dayOf = (dow, from) => {
    const d = new Date(from + IST); // its UTC fields read as the clinic's clock
    d.setUTCDate(d.getUTCDate() + ((dow - d.getUTCDay() + 7) % 7));
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - IST;
  };
  const clock = (h, m = 0) => (h * 60 + m) * 60000;
  const [sun, mon, sat] = [0, 1, 6].map((dow) => dayOf(dow, Date.now() + 120 * DAY));
  await inClinic(pool, a.clinicId, async (db) => {
    const hours = Array.from({ length: 7 }, (_, d) => ({ closed: d === 0, open: '09:00', close: '18:00' }));
    await db.query('UPDATE clinics SET hours = $2 WHERE id = $1', [a.clinicId, JSON.stringify(hours)]);
    await db.query("UPDATE clinicians SET days = '{1,2,3,4,5}' WHERE id = $1", [doc.id]);
  });
  const visit = (start, dur = 30) => ({ id: randomUUID(), patientId: state.patients[0].id, clinicianId: doc.id, start, dur, type: 'Consultation', status: 'booked' });
  const book = (v) => A.sync({ upsert: { appointments: [v] } });
  const patchVisit = (id, p) => A.sync({ patch: { appointments: [{ id, ...p }] } });
  const taken = 'That time was just taken. Pick another one.';

  await check('a double booking is refused', async () => {
    const [first, second] = [visit(mon + clock(10)), visit(mon + clock(10, 15))];
    assert.equal((await book(first)).statusCode, 200);
    const res = await book(second);
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().message, taken);
    const saved = await inClinic(pool, a.clinicId, (db) => db.query('SELECT id FROM appointments WHERE id = ANY($1::uuid[])', [[first.id, second.id]]));
    assert.deepEqual(saved.rows.map((r) => r.id), [first.id], 'only the first is saved');
  });

  await check('two bookings of one slot at once: one wins', async () => {
    const codes = (await Promise.all([book(visit(mon + clock(11))), book(visit(mon + clock(11)))])).map((r) => r.statusCode).sort();
    assert.deepEqual(codes, [200, 409]);
  });

  await check('bringing back a cancelled visit into a taken slot is refused', async () => {
    const was = visit(mon + clock(14));
    assert.equal((await book(was)).statusCode, 200);
    assert.equal((await patchVisit(was.id, { status: 'cancelled' })).statusCode, 200);
    assert.equal((await book(visit(mon + clock(14)))).statusCode, 200, 'a cancelled visit frees its slot');
    const back = await patchVisit(was.id, { status: 'booked' });
    assert.equal(back.statusCode, 409);
    assert.equal(back.json().message, taken);
  });

  await check('opening hours are checked in clinic time', async () => {
    const refused = async (start, message) => {
      const res = await book(visit(start));
      assert.equal(res.statusCode, 400, message);
      assert.equal(res.json().message, message);
    };
    await refused(sun + clock(5), 'The clinic is closed on Sundays.'); // 23:30 UTC on Saturday
    await refused(sat + clock(10), `${doc.name} doesn't work on Saturdays.`);
    await refused(mon + clock(8, 45), 'The clinic opens at 09:00 (clinic time).');
    await refused(mon + clock(17, 45), 'The clinic closes at 18:00 (clinic time).');
    await refused(mon + clock(12, 15), 'That time overlaps the lunch break, 12:30–13:30 (clinic time).');
    assert.equal((await book(visit(mon + clock(9)))).statusCode, 200, '09:00 in Kolkata is 03:30 UTC');
  });

  await check('old visits stay editable', async () => {
    const old = await inClinic(pool, a.clinicId, async (db) => (await db.query('SELECT id, start_at FROM appointments ORDER BY start_at LIMIT 1')).rows[0]);
    const day = dayOf(1, old.start_at.getTime() - 60 * DAY); // a Monday before every other visit
    await inClinic(pool, a.clinicId, (db) => db.query('UPDATE appointments SET start_at = $2 WHERE id = $1', [old.id, new Date(day + clock(7))]));
    assert.equal((await patchVisit(old.id, { status: 'done' })).statusCode, 200, 'a status change is never checked against hours or the clock');
    assert.equal((await patchVisit(old.id, { start: day + clock(10) })).statusCode, 200, 'a past visit can be moved back (undo)');
    assert.equal((await patchVisit(old.id, { dur: 20 })).statusCode, 200, 'and resized');
    const res = await book(visit(day + clock(11)));
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().message, 'That time has already passed. Pick a later one.');
  });

  await check('moved or resized visits are checked', async () => {
    const [mover, blocker] = [visit(mon + clock(15)), visit(mon + clock(16))];
    assert.equal((await book(mover)).statusCode, 200);
    assert.equal((await book(blocker)).statusCode, 200);
    const off = state.clinicians[1]; // no Mondays
    await inClinic(pool, a.clinicId, (db) => db.query("UPDATE clinicians SET days = '{2,3,4,5}' WHERE id = $1", [off.id]));
    const refused = async (p, status, message) => {
      const res = await patchVisit(mover.id, p);
      assert.equal(res.statusCode, status, message);
      assert.equal(res.json().message, message);
    };
    await refused({ start: sun + clock(10) }, 400, 'The clinic is closed on Sundays.');
    await refused({ dur: 600 }, 400, 'The clinic closes at 18:00 (clinic time).');
    await refused({ clinicianId: off.id }, 400, `${off.name} doesn't work on Mondays.`);
    await refused({ start: mon + clock(16, 15) }, 409, taken);
    const kept = await inClinic(pool, a.clinicId, async (db) => (await db.query('SELECT start_at, dur_mins, clinician_id FROM appointments WHERE id = $1', [mover.id])).rows[0]);
    assert.deepEqual([kept.start_at.getTime(), kept.dur_mins, kept.clinician_id], [mover.start, 30, doc.id], 'a refused change saves nothing');
    assert.equal((await patchVisit(mover.id, { start: mon + clock(15, 30), dur: 20 })).statusCode, 200, 'a move inside the hours is saved');
  });
  await app.close();

  console.log(JSON.stringify({ ok: true, passed: results, imported: a.counts }));
} catch (e) {
  console.log(JSON.stringify({ ok: false, passed: results, error: e.message }));
  process.exitCode = 1;
} finally {
  await pool.end();
}
