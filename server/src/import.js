import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { connect, inClinic } from './db.js';
import { ts, day } from './data.js';

/** +91 is India, +1 the US (ADR-001 §2); anything else is refused for now. */
export function regionOf(phone) {
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  if (digits.startsWith('+91')) return 'in';
  if (digits.startsWith('+1')) return 'us';
  throw new Error(`Only +1 (US) and +91 (India) numbers are supported, not "${phone}".`);
}

/** Insert rows (arrays of values, in cols order) in chunks of multi-row INSERTs. */
async function insertMany(client, table, cols, rows) {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const values = chunk.map((r, j) => `(${r.map((_, k) => `$${j * cols.length + k + 1}`).join(', ')})`).join(', ');
    await client.query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES ${values}`, chunk.flat());
  }
}

/**
 * Import a WhatsappPlus backup (the demo's Settings › Data › Download backup, or its
 * localStorage) as a new clinic. Returns { clinicId, counts }. One transaction: all or nothing.
 */
export async function importBackup(pool, s) {
  if (!s || !s.clinic || !Array.isArray(s.patients)) throw new Error('This is not a WhatsappPlus backup.');
  const clinicId = randomUUID();
  const ids = { u: new Map(), c: new Map(), p: new Map(), a: new Map(), cv: new Map(), t: new Map(), b: new Map() };
  const map = (kind, old) => {
    if (old == null) return null;
    if (!ids[kind].has(old)) ids[kind].set(old, randomUUID());
    return ids[kind].get(old);
  };
  const known = (kind, old) => (old == null ? null : ids[kind].get(old) ?? null);
  // Links like #/patients/<id> or #/inbox/<id> point at the new IDs.
  const href = (h) => (h ? h.replace(/[^/#?]+/g, (seg) => known('p', seg) || known('cv', seg) || known('b', seg) || known('t', seg) || known('a', seg) || seg) : null);

  return inClinic(pool, clinicId, async (db) => {
    // Templates first: the reminder settings point at one.
    s.templates.forEach((t) => map('t', t.id));
    const reminders = { ...s.reminders, templateId: known('t', s.reminders?.templateId) };
    const { lastCleanup, ...privacy } = s.privacy || {};
    await db.query(
      'INSERT INTO clinics (id, name, phone, email, address, region, timezone, slot_mins, hours, settings) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [clinicId, s.clinic.name, s.clinic.phone, s.clinic.email, s.clinic.address, regionOf(s.whatsapp?.number || s.clinic.phone), s.clinic.timezone, s.clinic.slotMins || 15,
        JSON.stringify(s.clinic.hours), JSON.stringify({ reminders, autoReplies: s.autoReplies, savedReplies: s.savedReplies || [], privacy })],
    );
    const w = s.whatsapp || {};
    await db.query(
      `INSERT INTO whatsapp_accounts (clinic_id, connected, display_name, number, verified, quality, tier, waba_id, phone_number_id, webhook_url, verify_token, fields, checklist)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [clinicId, !!w.connected, w.displayName, w.number, !!w.verified, w.quality, w.tier, w.wabaId, w.phoneId, w.webhookUrl, w.verifyToken, w.fields || [], JSON.stringify(w.checklist || [])],
    );

    // Staff: a person already in the database (same email) is reused and just joins this clinic.
    for (const u of s.team) {
      const found = await db.query('SELECT id FROM users WHERE lower(email) = lower($1)', [u.email]);
      const id = found.rows[0]?.id || (await db.query('INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id', [u.email, u.name])).rows[0].id;
      ids.u.set(u.id, id);
      await db.query('INSERT INTO memberships (clinic_id, user_id, access, status, job_title) VALUES ($1,$2,$3,$4,$5)', [clinicId, id, u.access, u.status === 'invited' ? 'invited' : 'active', u.role]);
    }
    const userOfClinician = new Map(s.team.filter((u) => u.clinicianId).map((u) => [u.clinicianId, ids.u.get(u.id)]));
    await insertMany(db, 'clinicians', ['id', 'clinic_id', 'user_id', 'name', 'short_name', 'role', 'room', 'color', 'days'],
      s.clinicians.map((c) => [map('c', c.id), clinicId, userOfClinician.get(c.id) || null, c.name, c.short || c.name, c.role, c.room, c.color, c.days || []]));

    await insertMany(db, 'patients', ['id', 'clinic_id', 'first_name', 'last_name', 'sex', 'dob', 'phone', 'email', 'language', 'city', 'clinician_id', 'tags', 'consent', 'consent_at', 'allergies', 'conditions', 'last_checkup', 'created_at'],
      s.patients.map((p) => [map('p', p.id), clinicId, p.first, p.last, p.sex, day(p.dob), p.phone, p.email, p.language, p.city, known('c', p.clinicianId), p.tags || [], p.consent, ts(p.consentAt), p.allergies || [], p.conditions || [], ts(p.lastCheckup), ts(p.createdAt) || new Date()]));
    await insertMany(db, 'consent_events', ['clinic_id', 'patient_id', 'consent', 'at', 'source'],
      s.patients.filter((p) => p.consentAt).map((p) => [clinicId, known('p', p.id), p.consent, ts(p.consentAt), 'import']));
    await insertMany(db, 'patient_notes', ['clinic_id', 'patient_id', 'at', 'author_id', 'text'],
      s.patients.flatMap((p) => (p.notes || []).map((n) => [clinicId, known('p', p.id), ts(n.at), known('u', n.authorId), n.text])));

    await insertMany(db, 'appointments', ['id', 'clinic_id', 'patient_id', 'clinician_id', 'start_at', 'dur_mins', 'type', 'reason', 'source', 'status', 'start_delay_mins', 'arrived_at', 'called_at', 'finished_at', 'reminder_sent_at', 'reminder_state', 'missed_sent'],
      s.appointments.map((a) => [map('a', a.id), clinicId, known('p', a.patientId), known('c', a.clinicianId), ts(a.start), a.dur, a.type, a.reason || null, a.source || null, a.status, a.delay ?? null,
        ts(a.arrivedAt), ts(a.calledAt), ts(a.finishedAt), ts(a.reminder?.sentAt), a.reminder?.state || null, !!a.missedSent]));

    await insertMany(db, 'conversations', ['id', 'clinic_id', 'patient_id', 'assignee_id', 'labels', 'status', 'pinned', 'unread', 'last_inbound_at'],
      s.conversations.map((c) => [map('cv', c.id), clinicId, known('p', c.patientId), known('u', c.assigneeId), c.labels || [], c.status, !!c.pinned, c.unread || 0, ts(c.lastInboundAt)]));
    await insertMany(db, 'messages', ['clinic_id', 'conversation_id', 'dir', 'text', 'at', 'author_id', 'status', 'template', 'buttons', 'auto'],
      s.conversations.flatMap((c) => c.messages.map((m) => [clinicId, known('cv', c.id), m.dir, m.text, ts(m.at), known('u', m.authorId), m.status || null, m.template || null, m.buttons ? JSON.stringify(m.buttons) : null, !!m.auto])));

    await insertMany(db, 'templates', ['id', 'clinic_id', 'name', 'category', 'language', 'status', 'header', 'body', 'footer', 'params', 'buttons', 'reason', 'updated_at'],
      s.templates.map((t) => [known('t', t.id), clinicId, t.name, t.category, t.language, t.status, t.header || null, t.body, t.footer || null, t.params || [], JSON.stringify(t.buttons || []), t.reason || null, ts(t.updatedAt) || new Date()]));
    await insertMany(db, 'broadcasts', ['id', 'clinic_id', 'name', 'template_id', 'audience', 'fill', 'status', 'scheduled_at', 'started_at', 'sent_at', 'total', 'progress', 'stats', 'created_at'],
      s.broadcasts.map((b) => [map('b', b.id), clinicId, b.name, known('t', b.templateId), b.audience, JSON.stringify(b.fill || {}), b.status, ts(b.scheduledAt), ts(b.startedAt), ts(b.sentAt), b.total ?? null, b.progress ?? null, b.stats ? JSON.stringify(b.stats) : null, ts(b.createdAt) || new Date()]));

    await insertMany(db, 'notifications', ['clinic_id', 'at', 'text', 'href', 'icon', 'tone', 'read'],
      s.notifications.map((n) => [clinicId, ts(n.at), n.text, href(n.href), n.ico || null, n.tone || null, !!n.read]));
    await insertMany(db, 'activity', ['clinic_id', 'at', 'by_user', 'icon', 'text', 'subject', 'href'],
      (s.activity || []).map((e) => [clinicId, ts(e.at), known('u', e.by), e.ico || null, e.text, e.p || null, href(e.href)]));

    const counts = {
      team: s.team.length, clinicians: s.clinicians.length, patients: s.patients.length, appointments: s.appointments.length,
      conversations: s.conversations.length, messages: s.conversations.reduce((n, c) => n + c.messages.length, 0), templates: s.templates.length,
      broadcasts: s.broadcasts.length, notifications: s.notifications.length, activity: (s.activity || []).length,
    };
    return { clinicId, counts };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: npm run import -- <backup.json>');
    process.exit(1);
  }
  const pool = connect();
  try {
    const { clinicId, counts } = await importBackup(pool, JSON.parse(await readFile(file, 'utf8')));
    console.log(`Imported as clinic ${clinicId}:`, counts);
  } finally {
    await pool.end();
  }
}
