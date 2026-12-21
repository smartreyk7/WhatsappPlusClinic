// The clinic's data in the shape the screens use (the demo's state), read from and written to
// the tables. One field list per kind serves both directions, so they cannot drift apart.

import { assertBookable } from './booking.js';

export const ts = (ms) => (ms == null ? null : new Date(ms));
/** The demo stores birthdays as local midnight; keep the calendar date. */
export const day = (ms) => {
  if (ms == null) return null;
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const ms = (d) => (d == null ? null : d.getTime());
const DAY = 86400000;
const CONV = {
  ts: [ts, ms],
  date: [day, ms], // pg reads a date as local midnight, as the demo stores it
  json: [(v) => (v == null ? null : JSON.stringify(v)), (v) => v],
};

// [state key ('a.b' for nested), column, converter, default when the state has none]
const F = (key, col = key, conv = null, dflt = null) => ({ key, col, conv: conv && CONV[conv], dflt });
const KINDS = {
  clinicians: { table: 'clinicians', order: 'name', fields: [F('id'), F('name'), F('short', 'short_name'), F('role'), F('room'), F('color'), F('days', 'days', null, [])] },
  patients: {
    table: 'patients', order: 'created_at, id',
    fields: [F('id'), F('first', 'first_name'), F('last', 'last_name'), F('sex'), F('dob', 'dob', 'date'), F('phone'), F('email'), F('language'), F('city'),
      F('clinicianId', 'clinician_id'), F('tags', 'tags', null, []), F('consent'), F('consentAt', 'consent_at', 'ts'), F('allergies', 'allergies', null, []),
      F('conditions', 'conditions', null, []), F('lastCheckup', 'last_checkup', 'ts'), F('createdAt', 'created_at', 'ts', Date.now)],
    child: { key: 'notes', kind: 'notes', parent: 'patient_id' },
  },
  notes: { table: 'patient_notes', order: 'at', fields: [F('id'), F('at', 'at', 'ts'), F('authorId', 'author_id'), F('text')] },
  appointments: {
    table: 'appointments', order: 'start_at',
    fields: [F('id'), F('patientId', 'patient_id'), F('clinicianId', 'clinician_id'), F('start', 'start_at', 'ts'), F('dur', 'dur_mins'), F('type'), F('reason'), F('source'),
      F('status'), F('delay', 'start_delay_mins'), F('arrivedAt', 'arrived_at', 'ts'), F('calledAt', 'called_at', 'ts'), F('finishedAt', 'finished_at', 'ts'),
      F('reminder.sentAt', 'reminder_sent_at', 'ts'), F('reminder.state', 'reminder_state'), F('missedSent', 'missed_sent', null, false)],
  },
  conversations: {
    table: 'conversations', order: 'id',
    fields: [F('id'), F('patientId', 'patient_id'), F('assigneeId', 'assignee_id'), F('labels', 'labels', null, []), F('status'), F('unread', 'unread', null, 0), F('lastInboundAt', 'last_inbound_at', 'ts')],
    child: { key: 'messages', kind: 'messages', parent: 'conversation_id' },
  },
  messages: {
    table: 'messages', order: 'at, id',
    fields: [F('id'), F('dir'), F('text'), F('at', 'at', 'ts'), F('authorId', 'author_id'), F('status'), F('template'), F('buttons', 'buttons', 'json'), F('auto', 'auto', null, false)],
  },
  templates: {
    table: 'templates', order: 'updated_at DESC',
    fields: [F('id'), F('name'), F('category'), F('language'), F('status'), F('header'), F('body'), F('footer'), F('params', 'params', null, []),
      F('buttons', 'buttons', 'json', []), F('reason'), F('updatedAt', 'updated_at', 'ts', Date.now)],
  },
  broadcasts: {
    table: 'broadcasts', order: 'created_at DESC',
    fields: [F('id'), F('name'), F('templateId', 'template_id'), F('audience'), F('fill', 'fill', 'json', {}), F('status'), F('scheduledAt', 'scheduled_at', 'ts'),
      F('startedAt', 'started_at', 'ts'), F('sentAt', 'sent_at', 'ts'), F('total'), F('progress'), F('stats', 'stats', 'json'), F('createdAt', 'created_at', 'ts', Date.now)],
  },
  notifications: { table: 'notifications', order: 'at DESC', limit: 100, fields: [F('id'), F('at', 'at', 'ts'), F('text'), F('href'), F('ico', 'icon'), F('tone'), F('read', 'read', null, false)] },
  // The screens keep the latest 150 entries, as the demo does.
  activity: { table: 'activity', order: 'at DESC', limit: 150, fields: [F('id'), F('at', 'at', 'ts'), F('by', 'by_user'), F('ico', 'icon'), F('text'), F('p', 'subject'), F('href')] },
};
const CLINIC = [F('name'), F('phone'), F('email'), F('address'), F('timezone'), F('slotMins', 'slot_mins', null, 15), F('hours', 'hours', 'json')];
const WHATSAPP = [F('connected', 'connected', null, false), F('displayName', 'display_name'), F('number'), F('verified', 'verified', null, false), F('quality'), F('tier'),
  F('wabaId', 'waba_id'), F('phoneId', 'phone_number_id'), F('webhookUrl', 'webhook_url'), F('verifyToken', 'verify_token'), F('fields', 'fields', null, []), F('checklist', 'checklist', 'json', [])];
const SETTINGS = ['reminders', 'autoReplies', 'privacy', 'savedReplies']; // kept together in clinics.settings
/** Patient fields only the Edit patient form changes: saving them needs the edit lock (B3b). */
export const DETAIL_FIELDS = new Set(['first', 'last', 'sex', 'dob', 'phone', 'email', 'language', 'city', 'clinicianId', 'allergies']);
/** What only an Admin may change: everything under Settings, as in the demo (H6). */
const ADMIN_ONLY = new Set(['clinic', 'whatsapp', ...SETTINGS, 'team', 'clinicians']);
/** Saved in this order (a patient before its visits); removed in the reverse order. */
const ORDER = ['clinicians', 'team', 'templates', 'patients', 'appointments', 'conversations', 'broadcasts', 'notifications', 'activity'];

const get = (rec, key) => key.split('.').reduce((o, k) => o?.[k], rec);
const toDb = (f, rec) => {
  let v = get(rec, f.key);
  if (v == null) v = typeof f.dflt === 'function' ? f.dflt() : f.dflt;
  return f.conv ? f.conv[0](v) : v;
};
function fromRow(fields, row) {
  const rec = {};
  for (const f of fields) {
    const v = f.conv ? f.conv[1](row[f.col]) : row[f.col];
    const [a, b] = f.key.split('.');
    if (!b) rec[a] = v;
    else if (v != null) (rec[a] ??= {})[b] = v;
    else rec[a] ??= null; // a reminder that was never sent is null, as in the demo
  }
  return rec;
}

export class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function upsert(db, spec, clinicId, recs, parent = null) {
  const cols = ['clinic_id', ...(parent ? [parent.col] : []), ...spec.fields.map((f) => f.col)];
  const set = spec.fields.filter((f) => f.col !== 'id').map((f) => `${f.col} = EXCLUDED.${f.col}`).concat(parent ? [`${parent.col} = EXCLUDED.${parent.col}`] : []);
  for (let i = 0; i < recs.length; i += 500) {
    const chunk = recs.slice(i, i + 500);
    const values = chunk.map((r, j) => `(${cols.map((_, k) => `$${j * cols.length + k + 1}`).join(', ')})`).join(', ');
    const params = chunk.flatMap((r) => [clinicId, ...(parent ? [r[parent.idKey]] : []), ...spec.fields.map((f) => toDb(f, r))]);
    // A row with this id in another clinic is hidden by row-level security, so updating it fails.
    await db.query(`INSERT INTO ${spec.table} (${cols.join(', ')}) VALUES ${values} ON CONFLICT (id) DO UPDATE SET ${set.join(', ')}`, params);
  }
}

// Tags and labels arrive as { add, remove }: merged into what is stored, so two people tagging at once both keep theirs.
const isSetChange = (v) => v && typeof v === 'object' && !Array.isArray(v);
const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Change only the given fields of records that exist. A record someone removed is refused. */
async function patchRows(db, spec, rows) {
  for (const r of rows) {
    const fields = spec.fields.filter((f) => f.col !== 'id' && f.key.split('.')[0] in r);
    const sets = [];
    const params = [r.id];
    for (const f of fields) {
      const v = r[f.key];
      if (!isSetChange(v)) {
        params.push(toDb(f, r));
        sets.push(`${f.col} = $${params.length}`);
        continue;
      }
      if (!['tags', 'labels'].includes(f.key) || !strings(v.add) || !strings(v.remove)) throw new Refused(400, `${f.key} must be a list, or { add, remove } lists.`);
      params.push(v.add, v.remove);
      const [a, rm] = [params.length - 1, params.length];
      // Keeps the order things were first added in.
      sets.push(`${f.col} = ARRAY(SELECT x FROM unnest(${f.col} || $${a}::text[]) WITH ORDINALITY t(x, n) WHERE x <> ALL($${rm}::text[]) GROUP BY x ORDER BY min(n))`);
    }
    const res = sets.length
      ? await db.query(`UPDATE ${spec.table} SET ${sets.join(', ')} WHERE id = $1`, params)
      : await db.query(`SELECT 1 FROM ${spec.table} WHERE id = $1`, [r.id]);
    if (!res.rowCount) throw new Refused(409, 'That record was removed by someone else.');
  }
}

/** One patient with its notes, in the screens' shape, or null. Runs inside inClinic. */
export async function patientRecord(db, id) {
  const row = (await db.query('SELECT * FROM patients WHERE id = $1', [id])).rows[0];
  if (!row) return null;
  const notes = (await db.query('SELECT * FROM patient_notes WHERE patient_id = $1 ORDER BY at, id', [id])).rows;
  return { ...fromRow(KINDS.patients.fields, row), notes: notes.map((r) => fromRow(KINDS.notes.fields, r)) };
}

// The visits bootstrap sends ($1 and $2 are the window): those inside it, and per patient the latest done one before it
// and the earliest open one after it, so a patient's last and next visit can still be shown. One row per id, so no duplicates.
const SENT = `(start_at >= $1 AND start_at < $2
  OR id IN (SELECT DISTINCT ON (patient_id) id FROM appointments WHERE status = 'done' AND start_at < $1 ORDER BY patient_id, start_at DESC, id DESC)
  OR id IN (SELECT DISTINCT ON (patient_id) id FROM appointments WHERE status IN ('booked', 'confirmed', 'arrived') AND start_at >= $2 ORDER BY patient_id, start_at, id))`;
// From the start of the day 60 days ago up to, not including, the start of day 91 (so through the end of day 90), on the clinic's own clock (a day is not always 24 hours).
const WINDOW = `(date_trunc('day', now() AT TIME ZONE timezone) - interval '60 days') AT TIME ZONE timezone AS win_from,
  (date_trunc('day', now() AT TIME ZONE timezone) + interval '91 days') AT TIME ZONE timezone AS win_to`;

/** Everything the screens need, in the demo's shape. Runs inside inClinic. */
export async function bootstrap(db, clinicId, userId) {
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const all = async (k) => {
    const s = KINDS[k];
    const { rows } = await db.query(`SELECT * FROM ${s.table} ORDER BY ${s.order}${s.limit ? ` LIMIT ${s.limit}` : ''}`);
    return rows;
  };
  const clinic = await one(`SELECT *, ${WINDOW} FROM clinics WHERE id = $1`, [clinicId]);
  const wa = (await one('SELECT * FROM whatsapp_accounts')) || {};
  const grouped = async (k, parentCol) => {
    const map = new Map();
    for (const r of await all(k)) {
      if (!map.has(r[parentCol])) map.set(r[parentCol], []);
      map.get(r[parentCol]).push(fromRow(KINDS[k].fields, r));
    }
    return map;
  };
  const notes = await grouped('notes', 'patient_id');
  const messages = await grouped('messages', 'conversation_id');
  const list = async (k) => (await all(k)).map((r) => fromRow(KINDS[k].fields, r));
  const team = (await db.query(
    `SELECT u.id, u.name, u.email, m.access, m.status, m.job_title,
       (SELECT c.id FROM clinicians c WHERE c.user_id = u.id LIMIT 1) AS clinician_id
     FROM memberships m JOIN users u ON u.id = m.user_id ORDER BY u.name`,
  )).rows.map((r) => ({ id: r.id, name: r.name, role: r.job_title, access: r.access, email: r.email, status: r.status, clinicianId: r.clinician_id }));
  const win = [clinic.win_from, clinic.win_to];
  const visits = (await db.query(`SELECT * FROM appointments WHERE ${SENT} ORDER BY start_at, id`, win)).rows;
  const behind = (await db.query(`SELECT patient_id, count(*)::int AS n FROM appointments WHERE status = 'done' AND NOT ${SENT} GROUP BY patient_id`, win)).rows;
  // The same states the Campaigns numbers count (REMINDER_READ and REMINDER_REPLIED in src/core/select.js).
  const reminders = await one(
    `SELECT count(*)::int AS sent,
       count(*) FILTER (WHERE reminder_state IN ('read', 'confirmed', 'reschedule'))::int AS read,
       count(*) FILTER (WHERE reminder_state IN ('confirmed', 'reschedule'))::int AS replied
     FROM appointments WHERE start_at < $1 AND (reminder_sent_at IS NOT NULL OR reminder_state IS NOT NULL) AND reminder_state IS DISTINCT FROM 'failed'`,
    [clinic.win_from],
  );
  const span = await one('SELECT min(start_at) AS first, max(start_at) AS last, count(*)::int AS n FROM appointments');
  const { privacy, ...settings } = clinic.settings;
  return {
    v: 1,
    rev: 1,
    baseDay: new Date().setHours(0, 0, 0, 0),
    clinic: fromRow(CLINIC, clinic),
    whatsapp: { ...fromRow(WHATSAPP, wa), simulate: false },
    savedReplies: [],
    ...settings,
    privacy: { ...privacy, lastCleanup: null },
    team,
    clinicians: await list('clinicians'),
    patients: (await list('patients')).map((p) => ({ ...p, notes: notes.get(p.id) || [] })),
    appointments: visits.map((r) => fromRow(KINDS.appointments.fields, r)),
    conversations: (await list('conversations')).map((c) => ({ ...c, messages: messages.get(c.id) || [] })),
    templates: await list('templates'),
    broadcasts: await list('broadcasts'),
    notifications: await list('notifications'),
    activity: await list('activity'),
    meta: {
      userId,
      window: { from: ms(clinic.win_from), to: ms(clinic.win_to) },
      pastVisits: Object.fromEntries(behind.map((r) => [r.patient_id, r.n])),
      remindersBefore: reminders,
      firstVisitAt: ms(span.first),
      lastVisitAt: ms(span.last),
      appointmentCount: span.n,
    },
  };
}

/** One patient's visits, or those starting from `from` up to (not including) `to` (ms), in the demo's shape. Runs inside inClinic. */
export async function findAppointments(db, { from, to, patient }) {
  const [lo, hi] = [Number(from), Number(to)];
  if (!patient && !(hi - lo > 0 && hi - lo <= 400 * DAY)) throw new Refused(400, 'Ask for at most 400 days at a time.');
  const { rows } = patient
    ? await db.query('SELECT * FROM appointments WHERE patient_id = $1 ORDER BY start_at, id', [patient])
    : await db.query('SELECT * FROM appointments WHERE start_at >= $1 AND start_at < $2 ORDER BY start_at, id', [new Date(lo), new Date(hi)]);
  return { appointments: rows.map((r) => fromRow(KINDS.appointments.fields, r)) };
}

const isList = (v) => Array.isArray(v) && v.every((x) => x && typeof x === 'object' && typeof x.id === 'string');

/**
 * Opening hours and the past rule for new visits, and the hours for visits moved, resized or given to another clinician
 * (the patch is merged over the stored visit). A change of status or other fields is never checked here.
 */
async function checkBookings(db, clinicId, recs, patches) {
  const moved = patches.filter((p) => ['start', 'dur', 'clinicianId'].some((f) => f in p));
  if (!recs.length && !moved.length) return;
  const clinic = (await db.query('SELECT timezone, hours, slot_mins FROM clinics WHERE id = $1', [clinicId])).rows[0];
  const now = Date.now();
  for (const r of recs) await assertBookable(db, clinic, r, { isNew: true, now });
  if (!moved.length) return;
  const stored = new Map((await db.query('SELECT id, start_at, dur_mins, clinician_id FROM appointments WHERE id = ANY($1::uuid[])', [moved.map((p) => p.id)])).rows.map((r) => [r.id, r]));
  for (const p of moved) {
    const was = stored.get(p.id); // a visit that was removed is refused by the patch itself
    if (was) await assertBookable(db, clinic, { start: p.start ?? ms(was.start_at), dur: p.dur ?? was.dur_mins, clinicianId: p.clinicianId ?? was.clinician_id }, { isNew: false, now });
  }
}

/**
 * Apply what changed on screen: { upsert: {kind: [new records]}, patch: {kind: [{id, …changed fields}]}, remove: {kind: [ids]},
 * settings: {clinic, whatsapp, reminders, …} }.
 * Runs inside inClinic, so it is all or nothing. Returns a summary for the audit log.
 * shortcut: the server checks roles, types, the database rules and the booking rules, not each screen's own rules (template review); per-action endpoints come in B3b.
 */
export async function applyChanges(db, { clinicId, userId, access }, body) {
  const { upsert: up = {}, patch = {}, remove = {}, settings = {} } = body || {};
  const kinds = new Set([...Object.keys(up), ...Object.keys(patch), ...Object.keys(remove)]);
  for (const k of kinds) if (!ORDER.includes(k)) throw new Refused(400, `Unknown kind of record: ${k}`);
  for (const k of Object.keys(settings)) if (!ADMIN_ONLY.has(k) || ['team', 'clinicians'].includes(k)) throw new Refused(400, `Unknown setting: ${k}`);
  for (const k of Object.keys(up)) if (!isList(up[k])) throw new Refused(400, `${k} must be a list of records with ids.`);
  for (const k of Object.keys(patch)) if (k === 'team' || !isList(patch[k])) throw new Refused(400, `${k} changes must be a list of records with ids.`);
  for (const k of Object.keys(remove)) if (!Array.isArray(remove[k]) || !remove[k].every((x) => typeof x === 'string')) throw new Refused(400, `${k} removals must be a list of ids.`);
  if (access !== 'Admin' && [...kinds, ...Object.keys(settings)].some((k) => ADMIN_ONLY.has(k))) throw new Refused(403, 'Only an admin can change settings, the team or clinicians.');

  if (settings.clinic) {
    const vals = CLINIC.map((f) => toDb(f, settings.clinic));
    await db.query(`UPDATE clinics SET ${CLINIC.map((f, i) => `${f.col} = $${i + 2}`).join(', ')} WHERE id = $1`, [clinicId, ...vals]);
  }
  if (settings.whatsapp) {
    const cols = WHATSAPP.map((f) => f.col);
    await db.query(
      `INSERT INTO whatsapp_accounts (clinic_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
       ON CONFLICT (clinic_id) DO UPDATE SET ${cols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`,
      [clinicId, ...WHATSAPP.map((f) => toDb(f, settings.whatsapp))],
    );
  }
  const jsonSettings = Object.fromEntries(SETTINGS.filter((k) => settings[k] !== undefined).map((k) => [k, settings[k]]));
  if (jsonSettings.privacy) delete (jsonSettings.privacy = { ...jsonSettings.privacy }).lastCleanup;
  if (Object.keys(jsonSettings).length) await db.query('UPDATE clinics SET settings = settings || $2::jsonb WHERE id = $1', [clinicId, JSON.stringify(jsonSettings)]);

  for (const k of [...ORDER].reverse()) {
    if (!remove[k]?.length) continue;
    if (k === 'team') {
      await db.query('DELETE FROM memberships WHERE user_id = ANY($1::uuid[])', [remove[k]]);
      await db.query('DELETE FROM sessions WHERE clinic_id = $1 AND user_id = ANY($2::uuid[])', [clinicId, remove[k]]);
    } else await db.query(`DELETE FROM ${KINDS[k].table} WHERE id = ANY($1::uuid[])`, [remove[k]]);
  }

  for (const k of ORDER) {
    const recs = up[k] || [];
    const patches = patch[k] || [];
    if (!recs.length && !patches.length) continue;
    if (k === 'team') {
      await saveTeam(db, clinicId, recs);
      continue;
    }
    if (k === 'appointments') await checkBookings(db, clinicId, recs, patches);
    const all = [...recs, ...patches];
    const before = k === 'patients' ? new Map((await db.query('SELECT id, consent FROM patients WHERE id = ANY($1::uuid[])', [all.map((r) => r.id)])).rows.map((r) => [r.id, r.consent])) : null;
    if (recs.length) await upsert(db, KINDS[k], clinicId, recs);
    await patchRows(db, KINDS[k], patches);
    const child = KINDS[k].child;
    // shortcut: notes and messages are added and changed, never removed from here; the screens don't delete them in live mode.
    if (child) {
      const kids = all.flatMap((r) => (Array.isArray(r[child.key]) ? r[child.key] : []).map((c) => ({ ...c, _parent: r.id })));
      if (!isList(kids)) throw new Refused(400, `${child.key} must be records with ids.`);
      await upsert(db, KINDS[child.kind], clinicId, kids, { col: child.parent, idKey: '_parent' });
    }
    // Consent is a legal record: every change made here is logged with who made it.
    const changed = before ? all.filter((p) => 'consent' in p && before.get(p.id) !== p.consent) : [];
    for (const p of changed) {
      await db.query("INSERT INTO consent_events (clinic_id, patient_id, consent, at, source, by_user) VALUES ($1, $2, $3, now(), 'staff', $4)", [clinicId, p.id, p.consent, userId]);
    }
  }

  const admins = (await db.query("SELECT count(*)::int AS n FROM memberships WHERE access = 'Admin' AND status = 'active'")).rows[0].n;
  if (!admins) throw new Refused(400, 'Keep at least one admin on the team.');
  const count = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.length]));
  return { upsert: count(up), patch: count(patch), remove: count(remove), settings: Object.keys(settings) };
}

async function saveTeam(db, clinicId, recs) {
  for (const u of recs) {
    const exists = (await db.query('SELECT 1 FROM users WHERE id = $1', [u.id])).rowCount;
    const here = (await db.query('SELECT 1 FROM memberships WHERE user_id = $1', [u.id])).rowCount;
    if (exists && !here) throw new Refused(403, 'That person is not on this team.');
    // A person who has set a password keeps their sign-in email; only they may change it (B4b).
    await db.query(
      `INSERT INTO users (id, email, name) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = CASE WHEN users.password_hash IS NULL THEN EXCLUDED.email ELSE users.email END`,
      [u.id, u.email, u.name],
    );
    await db.query(
      `INSERT INTO memberships (clinic_id, user_id, access, status, job_title) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (clinic_id, user_id) DO UPDATE SET access = EXCLUDED.access, status = EXCLUDED.status, job_title = EXCLUDED.job_title`,
      [clinicId, u.id, u.access, u.status === 'invited' ? 'invited' : 'active', u.role ?? null],
    );
    await db.query('UPDATE clinicians SET user_id = NULL WHERE user_id = $1 AND id IS DISTINCT FROM $2::uuid', [u.id, u.clinicianId || null]);
    if (u.clinicianId) await db.query('UPDATE clinicians SET user_id = $1 WHERE id = $2', [u.id, u.clinicianId]);
  }
}
