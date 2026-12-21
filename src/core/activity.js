// Team activity: a short log of what people did, shown on Today.
// Entries: { id, at, by (team member id, or null for automation), ico, text, p, href }
// text holds "{p}" where the patient's (or item's) name goes, so the name can be emphasised.

import { now as clockNow } from './clock.js';
import { LIVE } from '../config.js';

const MAX = 150;
let seq = 0;
const newId = () => (LIVE ? crypto.randomUUID() : `ac${Date.now().toString(36)}${(seq++).toString(36)}`);

/** Add an entry inside an update() mutation. Returns its id so an undo can remove it. */
export function logActivity(s, { ico, text, p = '', href = '', by = s.meta.userId, at = clockNow() }) {
  if (!Array.isArray(s.activity)) s.activity = [];
  const id = newId();
  s.activity.unshift({ id, at, by, ico, text, p, href });
  if (s.activity.length > MAX) s.activity.length = MAX;
  return id;
}

export function dropActivity(s, id) {
  if (id && Array.isArray(s.activity)) s.activity = s.activity.filter((e) => e.id !== id);
}

/**
 * Older saved data has no log. Rebuild a believable one from what the data already records:
 * check-ins, call-ins, finished visits, replies, notes, new patients and templates sent for review.
 */
export function deriveActivity(s) {
  const now = clockNow();
  const since = now - 3 * 24 * 3600_000;
  const desk = s.team.filter((u) => u.access !== 'Clinician' && u.status === 'active').map((u) => u.id);
  const pick = (key) => desk[[...String(key)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % desk.length] || null;
  const pats = new Map(s.patients.map((p) => [p.id, p]));
  const name = (pid) => {
    const p = pats.get(pid);
    return p ? `${p.first} ${p.last}` : 'a patient';
  };
  const out = [];
  const add = (e) => e.at >= since && e.at <= now && out.push({ id: newId(), ...e });

  for (const a of s.appointments) {
    if (a.arrivedAt) add({ at: a.arrivedAt, by: pick(`${a.id}a`), ico: 'login', text: 'checked in {p}', p: name(a.patientId), href: `#/patients/${a.patientId}` });
    if (a.calledAt) add({ at: a.calledAt, by: pick(`${a.id}c`), ico: 'door', text: 'called {p} in', p: name(a.patientId), href: `#/patients/${a.patientId}` });
    if (a.finishedAt && a.status === 'done') add({ at: a.finishedAt, by: pick(`${a.id}f`), ico: 'check', text: 'marked {p} as seen', p: name(a.patientId), href: `#/patients/${a.patientId}` });
  }
  for (const c of s.conversations) {
    for (const m of c.messages) {
      if (m.dir === 'out' && m.authorId && !m.auto) {
        add({ at: m.at, by: m.authorId, ico: m.template ? 'template' : 'wa', text: m.template ? `sent {p} the ${String(m.template).replace(/_/g, ' ')} template` : 'replied to {p} on WhatsApp', p: name(c.patientId), href: `#/inbox/${c.id}` });
      }
      if (m.dir === 'note') add({ at: m.at, by: m.authorId, ico: 'note', text: "added a note to {p}'s chat", p: name(c.patientId), href: `#/inbox/${c.id}` });
    }
  }
  for (const p of s.patients) {
    if (p.createdAt) add({ at: p.createdAt, by: pick(`${p.id}n`), ico: 'userPlus', text: 'registered {p} as a new patient', p: `${p.first} ${p.last}`, href: `#/patients/${p.id}` });
  }
  for (const t of s.templates) {
    if (t.status === 'pending' && t.updatedAt) add({ at: t.updatedAt, by: pick(t.id), ico: 'template', text: 'submitted {p} for approval', p: t.name, href: '#/campaigns/templates' });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 60);
}
