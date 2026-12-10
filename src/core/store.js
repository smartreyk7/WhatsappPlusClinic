// Single in-memory store persisted to localStorage, with a simple subscribe API.
import { seed } from '../data/seed.js';
import { addDays, startOfDay, DAY } from './format.js';

const KEY = 'wpp:data:v1';
// Timestamp fields that move with the calendar when the app is opened on a later day.
const TS_KEYS = new Set(['at', 'start', 'scheduledAt', 'sentAt', 'createdAt', 'arrivedAt', 'calledAt', 'finishedAt', 'consentAt', 'lastCheckup', 'updatedAt', 'lastInboundAt']);

let state = null;
let saveTimer = 0;
const subs = new Set();

export function initStore() {
  state = load() || seed();
  state.rev = (state.rev || 0) + 1;
  save();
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
  state.rev = 1;
  save();
  subs.forEach((fn) => fn(state));
}

export const exportJSON = () => JSON.stringify(state, null, 2);

function save() {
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
