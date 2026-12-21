// Read helpers over the store, with indexes rebuilt only when the data changes.
import { db } from './store.js';
import { now } from './clock.js';
import { dayKey, startOfDay, addDays, atTime, parseHHMM, MIN, HOUR, DAY } from './format.js';
import { TAGS } from '../data/defs.js';
import { LIVE } from '../config.js';

let cache = { rev: -1 };

export function idx() {
  const s = db();
  // Same object and same rev: unchanged. Another tab, Reset or Restore swap the object, and
  // its rev can match ours.
  if (cache.state === s && cache.rev === s.rev) return cache;
  const byPatient = new Map();
  const byDay = new Map();
  for (const a of s.appointments) {
    if (!byPatient.has(a.patientId)) byPatient.set(a.patientId, []);
    byPatient.get(a.patientId).push(a);
    const k = dayKey(a.start);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(a);
  }
  const byStart = (x, y) => x.start - y.start;
  byPatient.forEach((l) => l.sort(byStart));
  byDay.forEach((l) => l.sort(byStart));
  cache = {
    state: s,
    rev: s.rev,
    patients: new Map(s.patients.map((p) => [p.id, p])),
    clinicians: new Map(s.clinicians.map((c) => [c.id, c])),
    team: new Map(s.team.map((u) => [u.id, u])),
    convs: new Map(s.conversations.map((c) => [c.id, c])),
    convByPatient: new Map(s.conversations.map((c) => [c.patientId, c])),
    byPatient,
    byDay,
  };
  return cache;
}

export const patient = (id) => idx().patients.get(id);
export const clinician = (id) => idx().clinicians.get(id);
export const member = (id) => idx().team.get(id);
export const conversation = (id) => idx().convs.get(id);
export const conversationFor = (pid) => idx().convByPatient.get(pid);
export const apptsFor = (pid) => idx().byPatient.get(pid) || [];
export const apptsOn = (t) => idx().byDay.get(dayKey(t)) || [];
export const fullName = (p) => (p ? `${p.first} ${p.last}` : 'Unknown patient');
export const me = () => member(db().meta.userId);
/** What the signed-in person may do: only Admins change settings and the team; everyone uses the rest. */
export const can = (action) => (action === 'settings' ? me()?.access === 'Admin' : true);
export const staff = () => db().team.filter((u) => u.access !== 'Clinician' && u.status === 'active');
export const authorName = (id) => (id ? member(id)?.name || 'Team' : 'Automation');

export const OPEN_STATUSES = new Set(['booked', 'confirmed', 'arrived', 'in_consult']);
export const endOf = (a) => a.start + a.dur * MIN;

export function lastVisit(pid, t = now()) {
  const list = apptsFor(pid);
  for (let i = list.length - 1; i >= 0; i--) if (list[i].status === 'done' && list[i].start <= t) return list[i];
  return null;
}
export const nextVisit = (pid, t = now()) =>
  apptsFor(pid).find((a) => (a.status === 'booked' || a.status === 'confirmed' || a.status === 'arrived') && endOf(a) > t) || null;
export const upcoming = (pid, t = now()) => apptsFor(pid).filter((a) => OPEN_STATUSES.has(a.status) && endOf(a) > t);
// Live: the done visits the server didn't send (meta.pastVisits) plus those loaded.
export const doneVisits = (pid) => (db().meta?.pastVisits?.[pid] || 0) + apptsFor(pid).filter((a) => a.status === 'done').length;

// ---- Opening hours ----------------------------------------------------------
export function hoursFor(day, clinicianId) {
  const dow = new Date(day).getDay();
  const h = db().clinic.hours[dow];
  if (!h || h.closed) return null;
  if (clinicianId && !clinician(clinicianId)?.days.includes(dow)) return null;
  const o = parseHHMM(h.open);
  const c = parseHHMM(h.close);
  const open = atTime(day, o.h, o.m);
  const close = atTime(day, c.h, c.m);
  const lunch = open < atTime(day, 12, 30) && close > atTime(day, 13, 30) ? [atTime(day, 12, 30), atTime(day, 13, 30)] : null;
  return { open, close, lunch };
}
export function capacityMins(day, clinicianId) {
  const h = hoursFor(day, clinicianId);
  return h ? (h.close - h.open) / MIN - (h.lunch ? 60 : 0) : 0;
}
export const isOpen = (day) => !!hoursFor(day);
/** The first free stretch of `mins` with this clinician from `from` on, looking `days` ahead. */
export function nextOpenSlot(clinicianId, from, mins = 15, days = 14) {
  for (let i = 0; i < days; i++) {
    const d = addDays(startOfDay(from), i);
    const at = nextFree(clinicianId, i === 0 ? from : d, mins);
    if (at) return at;
  }
  return null;
}

/**
 * Patients who need a new time and have nothing booked yet: those who tapped Reschedule on
 * a reminder, and those who missed or cancelled a visit in the last two weeks (or cancelled
 * one in the next two). One entry per patient, the most pressing first.
 */
export function toRebook(t = now()) {
  const s = db();
  const ahead = (a) => a.start > t && (a.status === 'booked' || a.status === 'confirmed');
  const booked = new Set(s.appointments.filter(ahead).map((a) => a.patientId));
  const asked = s.appointments.filter((a) => ahead(a) && a.reminder?.state === 'reschedule').map((a) => ({ kind: 'asked', a }));
  const askedIds = new Set(asked.map((x) => x.a.patientId));
  const lost = new Map();
  for (const a of s.appointments) {
    if (a.status !== 'no_show' && a.status !== 'cancelled') continue;
    if (a.start < t - 14 * DAY || a.start > t + 14 * DAY) continue;
    if (booked.has(a.patientId) || askedIds.has(a.patientId)) continue;
    const had = lost.get(a.patientId);
    if (!had || a.start > had.a.start) lost.set(a.patientId, { kind: a.status === 'no_show' ? 'missed' : 'cancelled', a });
  }
  const rank = { asked: 0, missed: 1, cancelled: 2 };
  return [...asked.sort((x, y) => x.a.start - y.a.start), ...[...lost.values()].sort((x, y) => rank[x.kind] - rank[y.kind] || y.a.start - x.a.start)];
}
/** Is the clinic open at this moment? Lunch counts as open: the front desk still answers. */
export function openAt(t) {
  const h = hoursFor(startOfDay(t));
  return !!h && t >= h.open && t < h.close;
}
/** When the clinic next opens after t (looking two weeks ahead), or null. */
export function nextOpening(t) {
  for (let i = 0; i < 14; i++) {
    const h = hoursFor(addDays(startOfDay(t), i));
    if (h && h.open > t) return h.open;
  }
  return null;
}
/** Total opening hours in a week, lunch included. */
export const weeklyOpenHours = () =>
  db().clinic.hours.reduce((sum, h) => {
    if (!h || h.closed) return sum;
    const o = parseHHMM(h.open);
    const c = parseHHMM(h.close);
    return sum + Math.max(0, c.h * 60 + c.m - (o.h * 60 + o.m)) / 60;
  }, 0);

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * What goes out on its own when a patient writes `text` at `at`: a keyword answer first,
 * then the away message when the clinic is closed, or else the greeting for a first message.
 */
export function autoRepliesFor(text, { at = now(), firstContact = false } = {}) {
  const a = db().autoReplies;
  const words = String(text).toLowerCase();
  const out = [];
  const rule = a.rules.find((r) => r.enabled && r.keyword && new RegExp(`(^|[^a-z0-9])${escRe(r.keyword.toLowerCase())}([^a-z0-9]|$)`).test(words));
  if (rule) out.push({ kind: 'keyword', text: rule.reply, rule });
  if (!openAt(at)) {
    if (a.away.enabled && a.away.text) out.push({ kind: 'away', text: a.away.text });
  } else if (firstContact && a.greeting.enabled && a.greeting.text) out.push({ kind: 'greeting', text: a.greeting.text });
  return out;
}
export function nextWorkingDay(t) {
  let d = addDays(startOfDay(t), 1);
  for (let i = 0; i < 14 && !isOpen(d); i++) d = addDays(d, 1);
  return d;
}
/** First free gap of at least `mins` for a clinician from time t onwards. */
export function nextFree(clinicianId, t, mins = 15) {
  const h = hoursFor(t, clinicianId);
  if (!h) return null;
  const step = 5 * MIN;
  let cursor = Math.max(h.open, Math.ceil(t / step) * step);
  const busy = apptsOn(t)
    .filter((a) => a.clinicianId === clinicianId && a.status !== 'cancelled' && a.status !== 'no_show')
    .map((a) => [a.start, endOf(a)]);
  if (h.lunch) busy.push(h.lunch);
  busy.sort((a, b) => a[0] - b[0]);
  for (const [s, e] of busy) {
    if (e <= cursor) continue;
    if (s - cursor >= mins * MIN) return cursor;
    cursor = Math.max(cursor, e);
  }
  return h.close - cursor >= mins * MIN ? cursor : null;
}

// ---- Inbox --------------------------------------------------------------------
export const unreadTotal = () => db().conversations.reduce((n, c) => n + (c.status === 'open' ? c.unread : 0), 0);
export const lastMessage = (c) => c.messages[c.messages.length - 1];
export const lastAt = (c) => lastMessage(c)?.at || 0;
/** The last message a person wrote: internal notes and automatic replies don't count. */
export function lastHuman(c) {
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i];
    if (m.dir === 'in' || (m.dir === 'out' && !m.auto)) return m;
  }
  return null;
}
// An away message or greeting doesn't answer the patient: they still wait for a person.
// Someone who opted out can't be answered on WhatsApp, so they aren't waiting on us.
export const waitingOnUs = (c) => c.status === 'open' && lastHuman(c)?.dir === 'in' && patient(c.patientId)?.consent !== 'opted_out';
/** Does this message, on its own, opt the patient out (Settings > Privacy)? */
export const isOptOut = (text) =>
  (db().privacy.optOutWords || '')
    .split(',')
    .map((w) => w.trim().toUpperCase())
    .filter(Boolean)
    .includes(String(text).trim().toUpperCase());
export const windowLeft = (c, t = now()) => (c?.lastInboundAt ? c.lastInboundAt + 24 * HOUR - t : -1);

/** WhatsApp rules: consent first, then free-form replies only inside the 24-hour window. */
export function canMessage(p, c, t = now()) {
  if (p.consent === 'opted_out') return { ok: false, reason: 'optout', text: `${p.first} opted out of WhatsApp messages. Add an internal note or call ${p.phone}.` };
  if (p.consent !== 'opted_in' && db().privacy.requireOptIn)
    return { ok: false, reason: 'consent', text: `${p.first} hasn't opted in to WhatsApp yet. Ask for consent before messaging.` };
  if (windowLeft(c, t) <= 0)
    return { ok: false, reason: 'window', text: `The 24-hour reply window is closed. WhatsApp only allows approved templates until ${p.first} writes back.` };
  return { ok: true, reason: '' };
}

export function medianReplyMins() {
  const gaps = [];
  for (const c of db().conversations) {
    let pending = null;
    for (const m of c.messages) {
      if (m.dir === 'in' && pending == null) pending = m.at;
      else if (m.dir === 'out' && !m.auto && pending != null) {
        gaps.push((m.at - pending) / MIN);
        pending = null;
      }
    }
  }
  if (!gaps.length) return 0;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

// ---- Patients & audiences ---------------------------------------------------
export const recallsDue = (t = now()) =>
  db()
    .patients.filter((p) => p.consent !== 'opted_out' && p.lastCheckup && t - p.lastCheckup > 365 * DAY)
    .sort((a, b) => a.lastCheckup - b.lastCheckup);

export function noShowStats(t = now(), days = 30) {
  const from = addDays(startOfDay(t), -days);
  const to = startOfDay(t);
  let n = 0;
  let ns = 0;
  let rn = 0;
  let rns = 0;
  let un = 0;
  let uns = 0;
  for (const a of db().appointments) {
    if (a.start < from || a.start >= to || (a.status !== 'done' && a.status !== 'no_show')) continue;
    const miss = a.status === 'no_show';
    n++;
    if (miss) ns++;
    if (a.reminder && a.reminder.state !== 'failed') {
      rn++;
      if (miss) rns++;
    } else {
      un++;
      if (miss) uns++;
    }
  }
  return { rate: n ? ns / n : 0, reminded: rn ? rns / rn : 0, unreminded: un ? uns / un : 0, total: n };
}

export function audienceMatch(key) {
  if (key === 'all') return () => true;
  if (key === 'recall') {
    const due = new Set(recallsDue().map((p) => p.id));
    return (p) => due.has(p.id);
  }
  if (key.startsWith('tag:')) return (p) => p.tags.includes(key.slice(4));
  if (key.startsWith('clin:')) return (p) => p.clinicianId === key.slice(5);
  return () => false;
}
export function audience(key) {
  const all = db().patients.filter(audienceMatch(key));
  const ids = all.filter((p) => p.consent === 'opted_in').map((p) => p.id);
  const optedOut = all.filter((p) => p.consent === 'opted_out').length;
  return { total: all.length, ids, excluded: all.length - ids.length, optedOut, pending: all.length - ids.length - optedOut };
}
/** One line on who an audience is, for pickers. */
export function audienceHint(key) {
  if (key === 'all') return 'Everyone who opted in';
  if (key === 'recall') return 'Yearly check-up overdue';
  if (key.startsWith('tag:')) return 'Patients with this tag';
  if (key.startsWith('clin:')) return 'Their usual clinician';
  return '';
}

// ---- Campaign numbers ------------------------------------------------------------
const reminderTemplateName = () => db().templates.find((t) => t.id === db().reminders?.templateId)?.name || 'appointment_reminder';
const REMINDER_READ = new Set(['read', 'confirmed', 'reschedule']);
const REMINDER_REPLIED = new Set(['confirmed', 'reschedule']);

/**
 * Template messages sent, read and replied to: one-to-one sends in conversations, batch
 * reminders (tracked on appointments) and broadcasts. With `since`, only what went out after it.
 */
function templateMessages(since = 0) {
  const rows = [];
  const remName = reminderTemplateName();
  // Live: reminders on visits before the window are already totalled in meta.remindersBefore (see templateUsage).
  const windowFrom = LIVE ? db().meta.window.from : 0;
  for (const c of db().conversations) {
    let answered = false; // an inbound message comes after this one
    for (let i = c.messages.length - 1; i >= 0; i--) {
      const m = c.messages[i];
      if (m.dir === 'in') answered = true;
      // Reminders that drew a reply are copied into the chat; the appointment already counts them.
      else if (m.template && m.at >= since && !(m.auto && m.template === remName)) rows.push({ name: m.template, kind: 'direct', sent: 1, read: m.status === 'read' ? 1 : 0, replied: answered ? 1 : 0 });
    }
  }
  for (const a of db().appointments) {
    const r = a.reminder;
    if (!r || a.start < windowFrom || r.sentAt < since || r.state === 'failed') continue;
    rows.push({ name: remName, kind: 'reminder', sent: 1, read: REMINDER_READ.has(r.state) ? 1 : 0, replied: REMINDER_REPLIED.has(r.state) ? 1 : 0 });
  }
  for (const b of db().broadcasts) {
    if (!b.stats || (b.sentAt || 0) < since) continue;
    const t = db().templates.find((x) => x.id === b.templateId);
    rows.push({ name: t?.name || '', kind: 'broadcast', sent: b.stats.sent, read: b.stats.read, replied: b.stats.replied, booked: b.stats.booked || 0 });
  }
  return rows;
}
/** Sent / read / replied counts per template name, all time. */
export function templateUsage() {
  const out = new Map();
  const rows = templateMessages();
  if (LIVE) rows.push({ name: reminderTemplateName(), ...db().meta.remindersBefore });
  for (const r of rows) {
    const u = out.get(r.name) || { sent: 0, read: 0, replied: 0 };
    u.sent += r.sent;
    u.read += r.read;
    u.replied += r.replied;
    out.set(r.name, u);
  }
  return out;
}
/** Totals for the Campaigns stats over the last `days`. */
export function campaignTotals(days = 30, t = now()) {
  const rows = templateMessages(t - days * DAY);
  const sum = (k, kind) => rows.reduce((s, r) => s + (!kind || r.kind === kind ? r[k] || 0 : 0), 0);
  return {
    sent: sum('sent'),
    read: sum('read'),
    replied: sum('replied'),
    reminders: sum('sent', 'reminder'),
    broadcast: sum('sent', 'broadcast'),
    direct: sum('sent', 'direct'),
    booked: sum('booked', 'broadcast'),
    broadcasts: rows.filter((r) => r.kind === 'broadcast').length,
  };
}
export function audienceOptions() {
  return [
    ['all', 'All patients'],
    ['recall', 'Recalls due'],
    ...Object.entries(TAGS).map(([k, v]) => [`tag:${k}`, v.label]),
    ...db().clinicians.map((c) => [`clin:${c.id}`, `${c.short}'s patients`]),
  ];
}
export const audienceLabel = (key) => audienceOptions().find(([k]) => k === key)?.[1] || key;
