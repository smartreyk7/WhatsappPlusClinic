// Single in-memory store persisted to localStorage, with a simple subscribe API.
import { seed, upgrade } from '../data/seed.js';
import { addDays, startOfDay, DAY } from './format.js';
import { deriveActivity } from './activity.js';
import { LIVE } from '../config.js';
import { snapshot, changes, saveChanges, loadAll } from './api.js';

const KEY = 'wpp:data:v1';
// Timestamp fields that move with the calendar when the app is opened on a later day.
const TS_KEYS = new Set(['at', 'start', 'scheduledAt', 'sentAt', 'createdAt', 'arrivedAt', 'calledAt', 'finishedAt', 'consentAt', 'lastCheckup', 'updatedAt', 'lastInboundAt']);

let state = null;
let saveTimer = 0;
let saveFailed = false;
let saved = null; // live: the records as the server last stored them
let pushing = Promise.resolve();
const subs = new Set();

export function initStore() {
  state = load() || seed();
  upgrade(state);
  // Data saved before the activity log existed: rebuild one from what it already records.
  if (!Array.isArray(state.activity)) state.activity = deriveActivity(state);
  state.rev = (state.rev || 0) + 1;
  save();

  // Another tab saved: adopt its data instead of overwriting it with our stale copy.
  window.addEventListener('storage', (e) => {
    if (e.storageArea !== localStorage || e.key !== KEY || e.newValue == null) return;
    const next = load();
    if (!next) return;
    upgrade(next);
    clearTimeout(saveTimer);
    saveTimer = 0;
    state = next;
    subs.forEach((fn) => fn(state));
  });
  // Don't lose the last 300 ms of changes when the tab is closed or reloaded.
  const flush = () => {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    save();
  };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
}

/** Live mode: start from what the server sent. Nothing is kept in this browser. */
export function initLive(data) {
  const first = !state;
  state = upgrade(data);
  saved = snapshot(state);
  // Send the last changes when the tab closes instead of waiting out the 300 ms.
  if (first) window.addEventListener('pagehide', () => saveTimer && (clearTimeout(saveTimer), push()));
}

export const db = () => state;

/** Live: send any waiting change now. Resolves when every save so far has finished (or failed). */
export function settled() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    push();
  }
  return pushing;
}

/** Live: take one record as the server holds it now, without sending it back. */
export function adoptRecord(kind, rec) {
  const i = state[kind].findIndex((x) => x.id === rec.id);
  if (i < 0) state[kind].push(rec);
  else state[kind][i] = rec;
  saved[kind].set(rec.id, JSON.stringify(rec));
  state.rev++;
  subs.forEach((fn) => fn(state));
}

/** Mutate the state, then notify subscribers and persist (debounced). */
export function update(mutate) {
  mutate(state);
  state.rev++;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(LIVE ? push : save, 300);
  subs.forEach((fn) => fn(state));
}

// Live: send what changed. Saves go one at a time, in order. A refused save puts the screens
// back to what the server holds and says why (wpp:sync), so nothing looks saved that isn't.
function push() {
  saveTimer = 0;
  pushing = pushing.then(async () => {
    const next = snapshot(state);
    const body = changes(saved, next, state);
    if (!body) return;
    try {
      await saveChanges(body);
      saved = next;
    } catch (e) {
      try {
        initLive(await loadAll());
        subs.forEach((fn) => fn(state));
      } catch {
        /* the server is down: keep the screen as it is; the message below says so */
      }
      window.dispatchEvent(new CustomEvent('wpp:sync', { detail: { message: e.message, status: e.status } }));
    }
  });
}

export function subscribe(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function reset() {
  if (LIVE) throw new Error('Reset is for the demo only.');
  state = upgrade(seed());
  state.activity = deriveActivity(state);
  state.rev = 1;
  save();
  subs.forEach((fn) => fn(state));
}

export const exportJSON = () => JSON.stringify(state, null, 2);

/** The parts a backup must have before it may replace this browser's data. */
const REQUIRED = ['clinic', 'whatsapp', 'reminders', 'autoReplies', 'privacy', 'team', 'clinicians', 'patients', 'appointments', 'conversations', 'templates'];

/** Why a parsed backup can't be restored, or null when it can. */
export function checkBackup(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.v !== 1 || typeof data.baseDay !== 'number') return "This file isn't a WhatsappPlus backup.";
  const missing = REQUIRED.filter((k) => data[k] == null);
  if (missing.length) return `This file isn't a full backup: it has no ${missing.slice(0, 3).join(', ')}.`;
  const lists = ['team', 'clinicians', 'patients', 'appointments', 'conversations', 'templates'];
  if (lists.some((k) => !Array.isArray(data[k]))) return 'This backup is damaged: some of its lists are not lists.';
  if (!data.clinic.hours || data.clinic.hours.length !== 7) return 'This backup is damaged: its opening hours are incomplete.';
  return null;
}

/** Replace everything with a checked backup. */
export function replaceAll(data) {
  if (LIVE) throw new Error('Restoring a backup is for the demo only.');
  // Same as opening saved data on a later day: dates move with the calendar.
  const days = Math.round((startOfDay(Date.now()) - data.baseDay) / DAY);
  if (days) {
    shift(data, days);
    data.baseDay = startOfDay(Date.now());
  }
  state = upgrade(data);
  if (!Array.isArray(state.activity)) state.activity = deriveActivity(state);
  state.rev = (state.rev || 0) + 1;
  clearTimeout(saveTimer);
  save();
  subs.forEach((fn) => fn(state));
}

function save() {
  saveTimer = 0;
  let ok = true;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    ok = false; // storage full or blocked: keep working in memory, and say so
  }
  // Announce only a change, so the warning shows once and clears on the next good save.
  if (saveFailed === !ok) return;
  saveFailed = !ok;
  window.dispatchEvent(new CustomEvent('wpp:save', { detail: { ok } }));
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s?.v !== 1) return null;
    const days = Math.round((startOfDay(Date.now()) - s.baseDay) / DAY);
    if (days) {
      shift(s, days);
      s.baseDay = startOfDay(Date.now());
    }
    return s;
  } catch {
    return null;
  }
}

function shift(node, days) {
  if (Array.isArray(node)) {
    node.forEach((n) => shift(n, days));
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (TS_KEYS.has(k) && typeof v === 'number') node[k] = addDays(v, days);
    else if (v && typeof v === 'object') shift(v, days);
  }
}
