// Write operations. Each returns enough to undo where the UI offers it.
import { db, update } from './store.js';
import { now } from './clock.js';
import { patient, clinician, conversationFor, nextVisit, apptsOn, audience, OPEN_STATUSES, autoRepliesFor, isOptOut } from './select.js';
import { longDay, shortDay, time, slug, plural, MIN } from './format.js';
import { logActivity, dropActivity } from './activity.js';
import { LIVE } from '../config.js';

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
// Live: the server's ids are UUIDs.
export const uid = (prefix) => (LIVE ? crypto.randomUUID() : `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`);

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
let readHook = null;
/** Called once a sent message has been read: the demo uses it to have patients answer. */
export const onMessageRead = (fn) => {
  readHook = fn;
};
// Live mode never simulates: delivery, Meta's review and broadcast sending come from WhatsApp (B5–B8).
function simulateDelivery(convId, msgId) {
  if (LIVE) return;
  setTimeout(() => queueTick(convId, msgId, 'delivered'), 700 + Math.random() * 900);
  const readAt = 3200 + Math.random() * 5000;
  setTimeout(() => queueTick(convId, msgId, 'read'), readAt);
  if (readHook) setTimeout(() => readHook(convId, msgId), readAt + 500);
}

/** Why nothing can be sent on WhatsApp right now, or null when sending is allowed. */
export function sendBlock(kind = 'message') {
  const s = db();
  // Live mode only stores data for now: nothing may look sent until real sending exists.
  if (LIVE) return 'Sending on WhatsApp is not connected yet in the live app (task B5).';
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

/**
 * A patient's WhatsApp message arrives: what the webhook calls once the app has a server.
 * The clinic's rules run in order: an opt-out keyword marks the patient as opted out and
 * nothing is sent back; otherwise keyword replies, the away message or the greeting go out,
 * as Settings > Auto-replies describes. Returns the conversation id.
 */
export function receiveMessage(pid, text, { label = null } = {}) {
  const s = db();
  const p = find(s.patients, pid);
  if (!p || !s.whatsapp.connected || !String(text).trim()) return null;
  const t = now();
  const before = s.conversations.find((x) => x.patientId === pid);
  const firstContact = !before || !before.messages.some((m) => m.dir === 'in');
  const optOut = isOptOut(text);
  let convId = null;
  update((st) => {
    const c = st.conversations.find((x) => x.patientId === pid) || newConversation(st, pid);
    const pt = find(st.patients, pid);
    convId = c.id;
    c.messages.push({ id: uid('m'), dir: 'in', text, at: t });
    c.lastInboundAt = t;
    c.unread += 1;
    c.status = 'open';
    if (label && !c.labels.includes(label)) c.labels.push(label);
    if (optOut && pt.consent !== 'opted_out') {
      pt.consent = 'opted_out';
      c.messages.push({ id: uid('m'), dir: 'note', text: `${pt.first} sent ${text.trim().toUpperCase()}, so they are now opted out of WhatsApp messages.`, at: t + 1, authorId: null });
    }
    st.notifications.unshift({ id: uid('n'), at: t, text: `${pt.first} ${pt.last}: ${text.length > 70 ? `${text.slice(0, 67)}…` : text}`, href: `#/inbox/${c.id}`, read: false, ico: 'wa', tone: 'green' });
    if (st.notifications.length > 60) st.notifications.length = 60;
  });
  window.dispatchEvent(new CustomEvent('wpp:inbound', { detail: { patientId: pid } })); // the shell announces it to screen readers
  // Automatic replies follow the same consent rule as a person replying.
  const allowed = p.consent === 'opted_in' || (p.consent === 'pending' && !s.privacy.requireOptIn);
  if (!optOut && allowed) {
    autoRepliesFor(text, { at: t, firstContact }).forEach((r, i) => setTimeout(() => sendMessage(convId, { text: r.text, auto: true }), 1200 + i * 900));
  }
  return convId;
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
/** The whole message a patient receives: optional header, body, optional footer. */
export const templateText = (tpl, vars) => [tpl.header, fillTemplate(tpl, vars), tpl.footer].filter(Boolean).join('\n\n');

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
      const m = { id: uid('m'), dir: 'out', text: templateText(tpl, varsFor(pid)), at: now(), status: 'sent', authorId: s.meta.userId, template: tpl.name };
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
    logActivity(s, { ico: 'template', text: 'submitted {p} for approval', p: tpl.name, href: '#/campaigns/templates' });
  });
  reviewLater(id);
  return id;
}

/** Send a changed template (usually a rejected one) back to Meta. */
export function resubmitTemplate(id, data) {
  update((s) => {
    const t = find(s.templates, id);
    if (!t) return;
    Object.assign(t, data, { status: 'pending', reason: null, updatedAt: now() });
    logActivity(s, { ico: 'template', text: 'resubmitted {p} for approval', p: t.name, href: '#/campaigns/templates' });
  });
  reviewLater(id);
}

/** Simulated review by Meta: a pending template is approved a few seconds later. */
function reviewLater(id) {
  if (LIVE) return;
  setTimeout(() => {
    update((s) => {
      const t = find(s.templates, id);
      if (!t || t.status !== 'pending') return;
      t.status = 'approved';
      t.updatedAt = now();
      s.notifications.unshift({ id: uid('n'), at: now(), text: `Template ${t.name} was approved and can be used now`, href: '#/campaigns/templates', read: false, ico: 'template', tone: 'green' });
    });
  }, 7000);
}

/** Why a template can't be deleted, or ''. */
export function templateInUse(id) {
  const s = db();
  if (s.reminders.templateId === id) return 'This template is used for reminders. Pick another one in Settings first.';
  if (s.reminders.missed?.enabled && s.templates.find((t) => t.id === id)?.name === 'missed_appointment')
    return 'The missed-appointment message uses this template. Turn it off in Settings > Reminders first.';
  if (s.broadcasts.some((b) => b.templateId === id && b.status !== 'sent')) return 'A draft or scheduled broadcast uses this template.';
  return '';
}

/** Delete a template; returns undo. */
export function deleteTemplate(id) {
  let gone = null;
  let at = -1;
  update((s) => {
    at = s.templates.findIndex((t) => t.id === id);
    if (at >= 0) [gone] = s.templates.splice(at, 1);
  });
  return gone ? () => update((s) => s.templates.splice(Math.min(at, s.templates.length), 0, gone)) : null;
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
  if (status === 'no_show' && prev.status !== 'no_show') queueMissedMessage(id);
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
  const asked = [];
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
      asked.push(a.patientId);
      s.notifications.unshift({ id: uid('n'), at: t, text: `${p.first} ${p.last} asked to reschedule ${shortDay(a.start)} at ${time(a.start)}`, href: `#/inbox/${c.id}`, read: false, ico: 'calendar', tone: 'violet' });
    }
  });
  asked.forEach((pid) => window.dispatchEvent(new CustomEvent('wpp:inbound', { detail: { patientId: pid } })));
}

// Simulated outcome of one reminder: what the patient ends up doing with it.
function playReminder(id, final) {
  if (LIVE) return;
  const steps = final === 'failed' ? ['failed'] : ['delivered', ...(final === 'delivered' ? [] : ['read']), ...(final === 'confirmed' || final === 'reschedule' ? [final] : [])];
  let at = 500;
  for (const st of steps) {
    at += 700 + Math.random() * 2600;
    setTimeout(() => queueReminder(id, st), at);
  }
}
const pickOutcome = (odds) => {
  let r = Math.random();
  for (const [state, p] of odds) if ((r -= p) < 0) return state;
  return odds[odds.length - 1][0];
};

/** Visits on `day` still to come whose reminder went out but which nobody has confirmed. */
export const nudgeable = (day, t = now()) =>
  apptsOn(day).filter(
    (a) => a.status === 'booked' && a.start > t && a.reminder && !a.reminder.nudgedAt && ['sent', 'delivered', 'read'].includes(a.reminder.state) && patient(a.patientId)?.consent === 'opted_in',
  );

/** The second reminder: a short nudge, only to patients who haven't confirmed. */
export function sendNudges(day) {
  if (sendBlock('reminder')) return 0;
  if (!db().reminders.nudge?.enabled) return 0;
  const ids = nudgeable(day).map((a) => a.id);
  if (!ids.length) return 0;
  const t = now();
  const set = new Set(ids);
  update((s) => {
    for (const a of s.appointments) if (set.has(a.id)) Object.assign(a.reminder, { state: 'sent', nudgedAt: t });
    logActivity(s, { ico: 'send', text: 'sent {p}', p: `${ids.length} reminder ${ids.length === 1 ? 'nudge' : 'nudges'} for ${shortDay(day)}`, href: '#/schedule' });
  });
  for (const id of ids) playReminder(id, pickOutcome([['confirmed', 0.55], ['read', 0.25], ['delivered', 0.12], ['reschedule', 0.05], ['failed', 0.03]]));
  return ids.length;
}

// ---- Missed-appointment message -------------------------------------------------
export const missedTemplate = () => db().templates.find((t) => t.name === 'missed_appointment' && t.status === 'approved') || null;
// Long enough to use the Undo on "marked as a no-show" before anything reaches the patient.
const MISSED_DELAY = 8000;
function queueMissedMessage(id) {
  if (!db().reminders.missed?.enabled) return;
  setTimeout(() => {
    const s = db();
    const a = find(s.appointments, id);
    const p = a && patient(a.patientId);
    const tpl = missedTemplate();
    if (!a || a.status !== 'no_show' || a.missedSent || !s.reminders.missed?.enabled) return;
    if (!p || p.consent !== 'opted_in' || !tpl || sendBlock()) return;
    let sent = null;
    update((st) => {
      const x = find(st.appointments, id);
      const c = st.conversations.find((v) => v.patientId === p.id) || newConversation(st, p.id);
      const m = { id: uid('m'), dir: 'out', text: templateText(tpl, templateVars(tpl, p, x)), at: now(), status: 'sent', authorId: null, auto: true, template: tpl.name, buttons: [...(tpl.buttons || [])] };
      c.messages.push(m);
      x.missedSent = true;
      sent = [c.id, m.id];
    });
    if (sent) simulateDelivery(...sent);
  }, MISSED_DELAY);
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
  for (const id of ids) playReminder(id, pickOutcome([['confirmed', 0.64], ['read', 0.16], ['delivered', 0.11], ['reschedule', 0.05], ['failed', 0.04]]));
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
  if (!LIVE) for (const step of ['delivered', 'read', ...(Math.random() < 0.7 ? ['confirmed'] : [])]) {
    at += 900 + Math.random() * 2200;
    setTimeout(() => queueReminder(apptId, step), at);
  }
  return null;
}

// ---- Broadcasts -------------------------------------------------------------------
/** Per-variable fill for a broadcast: a patient field, or one text for everyone ('custom'). */
export const defaultFill = (tpl) => (tpl?.params || []).map((k) => (k === 'custom' || k === 'closure_date' || k === 'code' ? { key: 'custom', text: '' } : { key: k }));

/** The values one patient gets for a broadcast's variables. */
export function broadcastVars(tpl, fill, p) {
  const fills = fill?.length === (tpl.params || []).length ? fill : defaultFill(tpl);
  return fills.map((f) => (f.key === 'custom' ? f.text || '' : templateVars({ params: [f.key] }, p)[0]));
}

/** Why a broadcast can't go out yet, or '' when it can. */
export function broadcastIssue(b) {
  const tpl = b && templateById(b.templateId);
  if (!tpl) return 'Its template was deleted. Pick another one.';
  if (tpl.status === 'pending') return `${tpl.name} is still in review with Meta.`;
  if (tpl.status === 'rejected') return `${tpl.name} was rejected. Pick another template.`;
  if (!audience(b.audience).ids.length) return 'Nobody in this audience has opted in to WhatsApp.';
  const fills = b.fill?.length === (tpl.params || []).length ? b.fill : defaultFill(tpl);
  const gap = fills.findIndex((f) => f.key === 'custom' && !String(f.text || '').trim());
  if (gap >= 0) return `Fill in {{${gap + 1}}} before sending.`;
  return '';
}

export function saveBroadcast(data, id = null) {
  if (id) {
    update((s) => Object.assign(find(s.broadcasts, id), data));
    return id;
  }
  const nid = uid('b');
  update((s) => s.broadcasts.unshift({ id: nid, createdAt: now(), ...data }));
  return nid;
}

export function duplicateBroadcast(id) {
  const b = find(db().broadcasts, id);
  if (!b) return null;
  return saveBroadcast({ name: `${b.name} (copy)`, templateId: b.templateId, audience: b.audience, fill: b.fill ? structuredClone(b.fill) : undefined, status: 'draft', scheduledAt: null });
}

/** Delete a draft; returns undo. */
export function deleteBroadcast(id) {
  let gone = null;
  let at = -1;
  update((s) => {
    at = s.broadcasts.findIndex((b) => b.id === id);
    if (at >= 0 && s.broadcasts[at].status === 'draft') [gone] = s.broadcasts.splice(at, 1);
  });
  return gone ? () => update((s) => s.broadcasts.splice(Math.min(at, s.broadcasts.length), 0, gone)) : null;
}

/** Move a scheduled broadcast back to drafts; returns undo. */
export function unscheduleBroadcast(id) {
  let when = null;
  update((s) => {
    const b = find(s.broadcasts, id);
    if (b?.status !== 'scheduled') return;
    when = b.scheduledAt;
    Object.assign(b, { status: 'draft', scheduledAt: null });
  });
  return when
    ? () =>
        update((s) => {
          const b = find(s.broadcasts, id);
          if (b?.status === 'draft' && when > now()) Object.assign(b, { status: 'scheduled', scheduledAt: when });
        })
    : null;
}

/** Send a draft or scheduled broadcast. Returns false if it was not sent (already out, not ready or WhatsApp disconnected). */
export function sendBroadcast(id) {
  const b = find(db().broadcasts, id);
  if (!b || (b.status !== 'draft' && b.status !== 'scheduled') || sendBlock() || broadcastIssue(b)) return false;
  const n = audience(b.audience).ids.length;
  update((s) => {
    const x = find(s.broadcasts, id);
    logActivity(s, { ico: 'megaphone', text: `${x.status === 'scheduled' ? 'sent the scheduled broadcast' : 'sent the broadcast'} {p}`, p: x.name, href: '#/campaigns', by: x.status === 'scheduled' ? null : s.meta.userId });
    Object.assign(x, { status: 'sending', scheduledAt: null, startedAt: now(), total: n, progress: 0 });
  });
  resumeDelivery(id);
  return true;
}

// Delivery runs in steps so the card shows progress; replies and bookings then trickle in.
const deliveries = new Map();
export function resumeDelivery(id) {
  if (LIVE || deliveries.has(id)) return;
  const tick = () => {
    const x = find(db().broadcasts, id);
    if (!x || x.status !== 'sending') return deliveries.delete(id);
    const step = Math.max(1, Math.ceil(x.total / 7));
    if ((x.progress || 0) + step < x.total) {
      update((s) => {
        const y = find(s.broadcasts, id);
        if (y?.status === 'sending') y.progress = Math.min(y.total, (y.progress || 0) + step);
      });
      deliveries.set(id, setTimeout(tick, 420));
      return;
    }
    deliveries.delete(id);
    finishBroadcast(id);
  };
  deliveries.set(id, setTimeout(tick, 420));
}

function finishBroadcast(id) {
  const x = find(db().broadcasts, id);
  if (!x || x.status !== 'sending') return;
  const n = x.total;
  const jitter = (r) => r * (0.85 + Math.random() * 0.3);
  const goal = { delivered: Math.round(n * jitter(0.96)), read: Math.round(n * jitter(0.62)), replied: Math.round(n * jitter(0.09)), booked: Math.round(n * jitter(0.035)) };
  goal.delivered = Math.min(n, goal.delivered);
  goal.read = Math.min(goal.delivered, goal.read);
  update((s) => {
    const y = find(s.broadcasts, id);
    Object.assign(y, { status: 'sent', sentAt: now(), progress: n, stats: { sent: n, delivered: Math.round(goal.delivered * 0.9), read: Math.round(goal.read * 0.25), replied: 0, booked: 0 } });
    s.notifications.unshift({ id: uid('n'), at: now(), text: `Broadcast "${y.name}" went out to ${n} patients`, href: '#/campaigns', read: false, ico: 'megaphone', tone: 'green' });
  });
  // Reads, replies and bookings arrive over the next half minute.
  for (let i = 1; i <= 5; i++) {
    setTimeout(() => {
      update((s) => {
        const y = find(s.broadcasts, id);
        if (!y?.stats) return;
        const f = i / 5;
        for (const k of Object.keys(goal)) y.stats[k] = Math.max(y.stats[k], Math.round(goal[k] * (k === 'delivered' ? 0.9 + 0.1 * f : f)));
      });
    }, i * 5000 + Math.random() * 1500);
  }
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
  // Demo ids read like names; the live server needs a UUID.
  const base = slug(`${data.first}-${data.last}`) || 'patient';
  const taken = new Set(db().patients.map((p) => p.id));
  let nid = LIVE ? uid('p') : base;
  for (let i = 2; !LIVE && taken.has(nid); i++) nid = `${base}-${i}`;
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

// ---- Retention: Settings › Privacy › Keep conversations for ----
/** Remove messages (and notes) older than `months`. Returns how many went. */
export function purgeOldMessages(s, months) {
  const cut = new Date(now());
  cut.setMonth(cut.getMonth() - months);
  let removed = 0;
  s.conversations = s.conversations.filter((c) => {
    const kept = c.messages.filter((m) => m.at >= +cut);
    const gone = c.messages.length - kept.length;
    removed += gone;
    c.messages = kept;
    if (!kept.length) c.unread = 0; // a hidden empty chat must not count as unread
    // A resolved chat emptied here goes; an open one keeps its labels and assignee, and the inbox hides it until the patient writes.
    return !(gone && !kept.length && c.status === 'resolved');
  });
  return removed;
}

/** Apply the retention setting and record the clean-up. Runs on load and once a day. */
export function applyRetention() {
  update((s) => {
    const months = s.privacy.retentionMonths;
    const removed = purgeOldMessages(s, months);
    s.privacy.lastCleanup = { at: now(), removed, months };
    if (removed) logActivity(s, { ico: 'trash', text: `removed ${plural(removed, 'message')} older than ${months} months`, by: null });
  });
}

/** Demo only: act as another staff member (Settings follow their access). */
export function switchUser(id) {
  update((s) => (s.meta.userId = id));
}
