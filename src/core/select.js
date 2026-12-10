// Read helpers over the store, with indexes rebuilt only when the data changes.
import { db } from './store.js';
import { now } from './clock.js';
import { dayKey, startOfDay, addDays, atTime, parseHHMM, MIN, HOUR, DAY } from './format.js';
import { TAGS } from '../data/defs.js';

let cache = { rev: -1 };

export function idx() {
  const s = db();
  if (cache.rev === s.rev) return cache;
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
export const staff = () => db().team.filter((u) => u.access !== 'Clinician' && u.status === 'active');
export const authorName = (id) => (id ? member(id)?.name || 'Team' : 'Automation');

export const OPEN_STATUSES = new Set(['booked', 'confirmed', 'arrived', 'in_consult']);
const endOf = (a) => a.start + a.dur * MIN;

export function lastVisit(pid, t = now()) {
  const list = apptsFor(pid);
  for (let i = list.length - 1; i >= 0; i--) if (list[i].status === 'done' && list[i].start <= t) return list[i];
  return null;
}
export const nextVisit = (pid, t = now()) =>
  apptsFor(pid).find((a) => (a.status === 'booked' || a.status === 'confirmed' || a.status === 'arrived') && endOf(a) > t) || null;
export const upcoming = (pid, t = now()) => apptsFor(pid).filter((a) => OPEN_STATUSES.has(a.status) && endOf(a) > t);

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
export const waitingOnUs = (c) => c.status === 'open' && lastMessage(c)?.dir === 'in';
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
  return { total: all.length, ids, excluded: all.length - ids.length };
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
