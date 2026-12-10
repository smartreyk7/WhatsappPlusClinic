// Write operations. Each returns enough to undo where the UI offers it.
import { db, update } from './store.js';
import { now } from './clock.js';
import { patient, clinician, conversationFor, nextVisit, apptsOn, audience, OPEN_STATUSES } from './select.js';
import { longDay, shortDay, time, slug, MIN } from './format.js';
import { logActivity, dropActivity } from './activity.js';

const pname = (s, pid) => {
  const p = find(s.patients, pid);
  return p ? `${p.first} ${p.last}` : 'a patient';
};
const STATUS_LOG = {
  arrived: ['login', 'checked in {p}'],
  in_consult: ['door', 'called {p} in'],
  done: ['check', 'marked {p} as seen'],
  no_show: ['flag', 'marked {p} as a no-show'],
  cancelled: ['x', "cancelled {p}'s visit"],
};

let counter = 0;
export const uid = (prefix) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

const find = (list, id) => list.find((x) => x.id === id);
const newConversation = (s, pid, assigneeId = null) => {
  const c = { id: uid('cv'), patientId: pid, assigneeId, labels: [], status: 'open', unread: 0, lastInboundAt: null, messages: [] };
  s.conversations.push(c);
  return c;
};

// ---- Delivery simulation (sent → delivered → read), batched into few updates ----
const RANK = { sent: 1, delivered: 2, read: 3 };
const ticks = new Map();
let tickTimer = 0;
function queueTick(convId, msgId, status) {
  const cur = ticks.get(msgId);
  if (cur && RANK[cur.status] >= RANK[status]) return;
  ticks.set(msgId, { convId, status });
  if (!tickTimer) tickTimer = setTimeout(flushTicks, 350);
}
function flushTicks() {
  tickTimer = 0;
  const items = [...ticks.entries()];
  ticks.clear();
  update((s) => {
    for (const [msgId, { convId, status }] of items) {
      const m = find(s.conversations, convId)?.messages.find((x) => x.id === msgId);
      if (m && (RANK[status] || 0) > (RANK[m.status] || 0)) m.status = status;
    }
  });
}
function simulateDelivery(convId, msgId) {
  setTimeout(() => queueTick(convId, msgId, 'delivered'), 700 + Math.random() * 900);
  setTimeout(() => queueTick(convId, msgId, 'read'), 3200 + Math.random() * 5000);
}

/** Why nothing can be sent on WhatsApp right now, or null when sending is allowed. */
export function sendBlock(kind = 'message') {
  const s = db();
  if (!s.whatsapp.connected) return 'WhatsApp is disconnected. Connect a number in Settings first.';
  if (kind === 'reminder' && !s.reminders.enabled) return 'Reminders are turned off in Settings.';
  return null;
}

// ---- Conversations ------------------------------------------------------------
export function ensureConversation(pid) {
  const existing = conversationFor(pid);
  if (existing) return existing.id;
  let id;
  update((s) => {
    id = newConversation(s, pid, s.meta.userId).id;
  });
  return id;
}

export function sendMessage(convId, { text, template = null, buttons = null, auto = false } = {}) {
  if (sendBlock()) return null;
  const id = uid('m');
  update((s) => {
    const c = find(s.conversations, convId);
    if (!c) return;
    const m = { id, dir: 'out', text, at: now(), status: 'sent', authorId: auto ? null : s.meta.userId };
    if (template) m.template = template;
    if (buttons?.length) m.buttons = [...buttons];
    if (auto) m.auto = true;
    c.messages.push(m);
    c.status = 'open';
    if (!auto) logActivity(s, { ico: 'wa', text: 'replied to {p} on WhatsApp', p: pname(s, c.patientId), href: `#/inbox/${c.id}` });
  });
  simulateDelivery(convId, id);
  return id;
}

export function addConvNote(convId, text) {
  update((s) => {
    const c = find(s.conversations, convId);
    if (!c) return;
    c.messages.push({ id: uid('m'), dir: 'note', text, at: now(), authorId: s.meta.userId });
    logActivity(s, { ico: 'note', text: "added a note to {p}'s chat", p: pname(s, c.patientId), href: `#/inbox/${c.id}` });
  });
}

export function markRead(convId) {
  update((s) => {
    const c = find(s.conversations, convId);
    if (c) c.unread = 0;
  });
}

/** Shallow patch with undo (labels, assignee, status, unread). */
export function patchConversation(convId, patch) {
  let prev = null;
  let logged = null;
  update((s) => {
    const c = find(s.conversations, convId);
    if (!c) return;
    prev = Object.fromEntries(Object.keys(patch).map((k) => [k, structuredClone(c[k])]));
    Object.assign(c, patch);
    const href = `#/inbox/${c.id}`;
    if (patch.status === 'resolved' && prev.status !== 'resolved') logged = logActivity(s, { ico: 'check', text: "resolved {p}'s chat", p: pname(s, c.patientId), href });
    else if (patch.assigneeId && patch.assigneeId !== prev.assigneeId) {
      const to = find(s.team, patch.assigneeId);
      logged = logActivity(s, { ico: 'user', text: `assigned {p}'s chat to ${patch.assigneeId === s.meta.userId ? 'themselves' : to?.name || 'a teammate'}`, p: pname(s, c.patientId), href });
    }
  });
  return () =>
    update((s) => {
      const c = find(s.conversations, convId);
      if (c && prev) Object.assign(c, prev);
      dropActivity(s, logged);
    });
}

// ---- Templates ------------------------------------------------------------------
export const templateById = (id) => db().templates.find((t) => t.id === id);
export const templateByName = (name) => db().templates.find((t) => t.name === name);
export const fillTemplate = (tpl, vars) => tpl.body.replace(/\{\{(\d+)\}\}/g, (_, i) => vars[Number(i) - 1] || `{{${i}}}`);

/** Default values for a template's variables for one patient (and optionally a specific visit). */
export function templateVars(tpl, p, appt = null) {
  const a = appt || (p ? nextVisit(p.id) : null);
  const clin = clinician(a?.clinicianId || p?.clinicianId);
  const values = {
    first_name: p?.first || 'there',
    clinician: clin?.name || 'your clinician',
    date: a ? longDay(a.start) : 'your appointment date',
    time: a ? time(a.start) : 'your appointment time',
    clinic: db().clinic.name,
    code: String(Math.floor(100000 + Math.random() * 900000)),
    closure_date: 'December 25',
    custom: '',
  };
  return (tpl.params || []).map((k) => values[k] ?? '');
}

/**
 * Send a template to each patient. `override` replaces all variables (single recipient);
 * `shared` supplies values for the 'custom' variables, by position, for every recipient.
 */
export function sendTemplateTo(pids, tpl, override = null, shared = null) {
  if (sendBlock()) return 0;
  const created = [];
  const varsFor = (pid) => override || templateVars(tpl, patient(pid)).map((v, i) => (tpl.params?.[i] === 'custom' && shared?.[i]) || v);
  update((s) => {
    for (const pid of pids) {
      const c = s.conversations.find((x) => x.patientId === pid) || newConversation(s, pid, s.meta.userId);
      const m = { id: uid('m'), dir: 'out', text: fillTemplate(tpl, varsFor(pid)), at: now(), status: 'sent', authorId: s.meta.userId, template: tpl.name };
      if (tpl.buttons?.length) m.buttons = [...tpl.buttons];
      c.messages.push(m);
      c.status = 'open';
      created.push([c.id, m.id]);
    }
    if (created.length === 1) logActivity(s, { ico: 'template', text: `sent {p} the ${tpl.name.replace(/_/g, ' ')} template`, p: pname(s, pids[0]), href: `#/inbox/${created[0][0]}` });
    else if (created.length) logActivity(s, { ico: 'template', text: `sent the ${tpl.name.replace(/_/g, ' ')} template to {p}`, p: `${created.length} patients`, href: '#/inbox' });
  });
  created.forEach(([c, m]) => simulateDelivery(c, m));
  return created.length;
}

export function submitTemplate(tpl) {
  const id = uid('t');
  update((s) => {
    s.templates.unshift({ id, status: 'pending', updatedAt: now(), ...tpl });
    logActivity(s, { ico: 'template', text: 'submitted {p} for approval', p: tpl.name, href: '#/campaigns' });
  });
  // Simulated review by Meta.
  setTimeout(() => {
    update((s) => {
      const t = find(s.templates, id);
      if (!t || t.status !== 'pending') return;
      t.status = 'approved';
      t.updatedAt = now();
      s.notifications.unshift({ id: uid('n'), at: now(), text: `Template ${t.name} was approved and can be used now`, href: '#/campaigns', read: false, ico: 'template', tone: 'green' });
    });
  }, 7000);
  return id;
}

// ---- Appointments -------------------------------------------------------------
export function conflicts({ clinicianId, start, dur, ignoreId = null }) {
  const end = start + dur * MIN;
  return apptsOn(start).filter(
    (a) => a.clinicianId === clinicianId && a.id !== ignoreId && a.status !== 'cancelled' && a.status !== 'no_show' && a.start < end && a.start + a.dur * MIN > start,
  );
}

/** The appointment that now holds this one's slot, if restoring it would double-book the clinician. */
export function restoreConflict(id) {
  const a = find(db().appointments, id);
  if (!a) return null;
  return conflicts({ clinicianId: a.clinicianId, start: a.start, dur: a.dur, ignoreId: id })[0] || null;
}

export function setApptStatus(id, status) {
  let prev = null;
  let logged = null;
  update((s) => {
    const a = find(s.appointments, id);
    if (!a) return;
    // Bringing back a cancelled / no-show visit must not double-book the clinician.
    if ((a.status === 'cancelled' || a.status === 'no_show') && OPEN_STATUSES.has(status) && restoreConflict(id)) return;
    prev = { status: a.status, arrivedAt: a.arrivedAt, calledAt: a.calledAt, finishedAt: a.finishedAt };
    a.status = status;
    const t = now();
    if (status === 'arrived') a.arrivedAt = t;
    if (status === 'in_consult') {
      a.calledAt = t;
      a.arrivedAt = a.arrivedAt || t;
    }
    if (status === 'done') a.finishedAt = t;
    const lg = STATUS_LOG[status];
    if (lg) logged = logActivity(s, { ico: lg[0], text: lg[1], p: pname(s, a.patientId), href: `#/patients/${a.patientId}` });
  });
  if (!prev) return null; // nothing changed
  return () =>
    update((s) => {
      const a = find(s.appointments, id);
      if (!a) return;
      if ((a.status === 'cancelled' || a.status === 'no_show') && OPEN_STATUSES.has(prev.status) && restoreConflict(id)) return;
      Object.assign(a, prev);
      dropActivity(s, logged);
    });
}

export function saveAppointment(data, editId = null) {
  let logged = null;
  if (editId) {
    let prev = null;
    update((s) => {
      const a = find(s.appointments, editId);
      if (!a) return;
      prev = structuredClone(a);
      Object.assign(a, data);
      const moved = prev.start !== data.start;
      if (moved || prev.clinicianId !== data.clinicianId) {
        a.reminder = null;
        if (a.status === 'confirmed') a.status = 'booked';
      }
      // A visit moved to a new time starts over: it is not waiting or in the room any more.
      if (moved && (a.status === 'arrived' || a.status === 'in_consult')) {
        a.status = 'booked';
        delete a.arrivedAt;
        delete a.calledAt;
      }
      if (moved) logged = logActivity(s, { ico: 'calendar', text: `moved {p} to ${shortDay(a.start)} at ${time(a.start)}`, p: pname(s, a.patientId), href: `#/patients/${a.patientId}` });
    });
    return {
      id: editId,
      undo: () =>
        update((s) => {
          const i = s.appointments.findIndex((x) => x.id === editId);
          if (i >= 0 && prev) s.appointments[i] = prev;
          dropActivity(s, logged);
        }),
    };
  }
  const id = uid('a');
  update((s) => {
    s.appointments.push({ id, status: 'booked', reminder: null, source: 'phone', ...data });
    const c = find(s.clinicians, data.clinicianId);
    logged = logActivity(s, { ico: 'calendarPlus', text: `booked {p}${c ? ` with ${c.short}` : ''}`, p: pname(s, data.patientId), href: `#/patients/${data.patientId}` });
  });
  return {
    id,
    undo: () =>
      update((s) => {
        s.appointments = s.appointments.filter((a) => a.id !== id);
        dropActivity(s, logged);
      }),
  };
}

// ---- Reminders ----------------------------------------------------------------
export const pendingReminders = (day) =>
  apptsOn(day).filter((a) => (a.status === 'booked' || a.status === 'confirmed') && !a.reminder && patient(a.patientId)?.consent === 'opted_in');

const remQueue = new Map();
let remTimer = 0;
function queueReminder(id, state) {
  remQueue.set(id, state);
  if (!remTimer) remTimer = setTimeout(flushReminders, 400);
}
function flushReminders() {
  remTimer = 0;
  const items = [...remQueue.entries()];
  remQueue.clear();
  const tpl = templateById(db().reminders.templateId) || templateByName('appointment_reminder');
  update((s) => {
    for (const [id, state] of items) {
      const a = find(s.appointments, id);
      if (!a?.reminder) continue;
      a.reminder.state = state;
      if (state === 'confirmed' && a.status === 'booked') a.status = 'confirmed';
      if (state !== 'reschedule' || !tpl) continue;
      // The patient tapped "Reschedule": surface it in the inbox.
      const p = find(s.patients, a.patientId);
      const c = s.conversations.find((x) => x.patientId === a.patientId) || newConversation(s, a.patientId);
      const t = now();
      c.messages.push({ id: uid('m'), dir: 'out', text: fillTemplate(tpl, templateVars(tpl, p, a)), at: a.reminder.sentAt, status: 'read', authorId: null, auto: true, template: tpl.name, buttons: [...(tpl.buttons || [])] });
      c.messages.push({ id: uid('m'), dir: 'in', text: 'Reschedule', at: t });
      c.messages.sort((x, y) => x.at - y.at);
      c.lastInboundAt = t;
      c.unread += 1;
      c.status = 'open';
      if (!c.labels.includes('reschedule')) c.labels.push('reschedule');
      s.notifications.unshift({ id: uid('n'), at: t, text: `${p.first} ${p.last} asked to reschedule ${shortDay(a.start)} at ${time(a.start)}`, href: `#/inbox/${c.id}`, read: false, ico: 'calendar', tone: 'violet' });
    }
  });
}

/** Send reminders for one day's appointments; statuses then update over the next few seconds. */
export function sendReminders(day) {
  if (sendBlock('reminder')) return 0;
  const ids = pendingReminders(day).map((a) => a.id);
  if (!ids.length) return 0;
  const t = now();
  const set = new Set(ids);
  update((s) => {
    for (const a of s.appointments) if (set.has(a.id)) a.reminder = { sentAt: t, state: 'sent' };
    logActivity(s, { ico: 'send', text: 'sent {p}', p: `${ids.length} reminders for ${shortDay(day)}`, href: '#/schedule' });
  });
  for (const id of ids) {
    const r = Math.random();
    const final = r < 0.64 ? 'confirmed' : r < 0.8 ? 'read' : r < 0.91 ? 'delivered' : r < 0.96 ? 'reschedule' : 'failed';
    const steps = final === 'failed' ? ['failed'] : ['delivered', ...(final === 'delivered' ? [] : ['read']), ...(final === 'confirmed' || final === 'reschedule' ? [final] : [])];
    let at = 500;
    for (const st of steps) {
      at += 700 + Math.random() * 2600;
      setTimeout(() => queueReminder(id, st), at);
    }
  }
  return ids.length;
}

/**
 * Send one appointment's reminder now (from the inbox). The message lands in the patient's
 * conversation and the reminder status then updates like a batch reminder.
 * Returns null when sent, or why it was not.
 */
export function sendReminderFor(apptId) {
  const why = sendBlock('reminder');
  if (why) return why;
  const a = find(db().appointments, apptId);
  const p = a && patient(a.patientId);
  const tpl = templateById(db().reminders.templateId) || templateByName('appointment_reminder');
  if (!a || !p) return 'That appointment no longer exists.';
  if (!tpl) return 'No reminder template is set up. Choose one in Settings.';
  if (p.consent !== 'opted_in') return `${p.first} hasn't opted in to WhatsApp messages.`;
  if (!sendTemplateTo([p.id], tpl, templateVars(tpl, p, a))) return sendBlock() || 'The reminder was not sent.';
  update((st) => {
    const x = find(st.appointments, apptId);
    if (x) x.reminder = { sentAt: now(), state: 'sent' };
  });
  let at = 400;
  for (const step of ['delivered', 'read', ...(Math.random() < 0.7 ? ['confirmed'] : [])]) {
    at += 900 + Math.random() * 2200;
    setTimeout(() => queueReminder(apptId, step), at);
  }
  return null;
}

// ---- Broadcasts -------------------------------------------------------------------
/** Send a draft or scheduled broadcast. Returns false if it was not sent (already out, missing or WhatsApp disconnected). */
export function sendBroadcast(id) {
  const b = find(db().broadcasts, id);
  if (!b || (b.status !== 'draft' && b.status !== 'scheduled') || sendBlock()) return false;
  const n = audience(b.audience).ids.length;
  update((s) => {
    const x = find(s.broadcasts, id);
    logActivity(s, { ico: 'megaphone', text: `${x.status === 'scheduled' ? 'sent the scheduled broadcast' : 'sent the broadcast'} {p}`, p: x.name, href: '#/campaigns', by: x.status === 'scheduled' ? null : s.meta.userId });
    x.status = 'sending';
    x.scheduledAt = null;
  });
  setTimeout(() => {
    update((s) => {
      const x = find(s.broadcasts, id);
      if (!x || x.status !== 'sending') return;
      x.status = 'sent';
      x.sentAt = now();
      x.stats = { sent: n, delivered: Math.round(n * 0.96), read: Math.round(n * 0.41), replied: Math.round(n * 0.03), booked: Math.round(n * 0.01) };
      s.notifications.unshift({ id: uid('n'), at: now(), text: `Broadcast "${x.name}" went out to ${n} patients`, href: '#/campaigns', read: false, ico: 'megaphone', tone: 'green' });
    });
  }, 2600);
  return true;
}

// ---- Patients ---------------------------------------------------------------------
export function savePatient(data, id = null) {
  if (id) {
    update((s) => {
      const p = find(s.patients, id);
      if (!p) return;
      if (data.consent === 'opted_in' && p.consent !== 'opted_in') p.consentAt = now();
      Object.assign(p, data);
    });
    return id;
  }
  const base = slug(`${data.first}-${data.last}`) || 'patient';
  const taken = new Set(db().patients.map((p) => p.id));
  let nid = base;
  for (let i = 2; taken.has(nid); i++) nid = `${base}-${i}`;
  update((s) => {
    s.patients.unshift({ id: nid, notes: [], allergies: [], conditions: [], lastCheckup: null, createdAt: now(), consentAt: data.consent === 'opted_in' ? now() : null, ...data });
    logActivity(s, { ico: 'userPlus', text: 'registered {p} as a new patient', p: `${data.first} ${data.last}`, href: `#/patients/${nid}` });
  });
  return nid;
}

export function setConsent(pid, consent) {
  let prev = null;
  update((s) => {
    const p = find(s.patients, pid);
    if (!p) return;
    prev = { consent: p.consent, consentAt: p.consentAt };
    p.consent = consent;
    if (consent === 'opted_in') p.consentAt = now();
  });
  return () =>
    update((s) => {
      const p = find(s.patients, pid);
      if (p && prev) Object.assign(p, prev);
    });
}

export function setTag(pids, tag, add) {
  const set = new Set(pids);
  update((s) => {
    for (const p of s.patients) {
      if (!set.has(p.id)) continue;
      const has = p.tags.includes(tag);
      if (add && !has) p.tags.push(tag);
      if (!add && has) p.tags = p.tags.filter((t) => t !== tag);
    }
  });
}

export function addPatientNote(pid, text) {
  update((s) => {
    const p = find(s.patients, pid);
    if (!p) return;
    p.notes.push({ id: uid('pn'), at: now(), authorId: s.meta.userId, text });
    logActivity(s, { ico: 'note', text: "added a note to {p}'s record", p: `${p.first} ${p.last}`, href: `#/patients/${p.id}` });
  });
}
