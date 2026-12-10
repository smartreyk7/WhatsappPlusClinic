// Single in-memory store persisted to localStorage, with a simple subscribe API.
import { seed } from '../data/seed.js';
import { addDays, startOfDay, DAY } from './format.js';
import { deriveActivity } from './activity.js';

const KEY = 'wpp:data:v1';
// Timestamp fields that move with the calendar when the app is opened on a later day.
const TS_KEYS = new Set(['at', 'start', 'scheduledAt', 'sentAt', 'createdAt', 'arrivedAt', 'calledAt', 'finishedAt', 'consentAt', 'lastCheckup', 'updatedAt', 'lastInboundAt']);

let state = null;
let saveTimer = 0;
const subs = new Set();

export function initStore() {
  state = load() || seed();
  // Data saved before the activity log existed: rebuild one from what it already records.
  if (!Array.isArray(state.activity)) state.activity = deriveActivity(state);
  state.rev = (state.rev || 0) + 1;
  save();

  // Another tab saved: adopt its data instead of overwriting it with our stale copy.
  window.addEventListener('storage', (e) => {
    if (e.storageArea !== localStorage || e.key !== KEY || e.newValue == null) return;
    const next = load();
    if (!next) return;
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

export const db = () => state;

/** Mutate the state, then notify subscribers and persist (debounced). */
export function update(mutate) {
  mutate(state);
  state.rev++;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
  subs.forEach((fn) => fn(state));
}

export function subscribe(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function reset() {
  state = seed();
  state.activity = deriveActivity(state);
  state.rev = 1;
  save();
  subs.forEach((fn) => fn(state));
}

export const exportJSON = () => JSON.stringify(state, null, 2);

function save() {
  saveTimer = 0;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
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
