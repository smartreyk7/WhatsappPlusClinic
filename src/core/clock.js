import { DEMO_DAY_START, LIVE } from '../config.js';

// Demo clock: starts at DEMO_DAY_START on the first open of each calendar day and then
// runs in real time. The offset is remembered, so a reload the same day carries on from
// where it was instead of jumping back before timestamps that are already stored.
const KEY = 'wpp:clock:v1';
let offset = 0;

const today = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export function initClock() {
  if (LIVE) return; // live mode runs on the real time
  const day = today();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved?.day === day && Number.isFinite(saved.offset)) {
      offset = saved.offset;
      return;
    }
  } catch {
    /* no saved clock, or storage blocked */
  }
  const d = new Date();
  d.setHours(DEMO_DAY_START.h, DEMO_DAY_START.m, 0, 0);
  offset = d.getTime() - Date.now();
  try {
    localStorage.setItem(KEY, JSON.stringify({ day, offset }));
  } catch {
    /* keep the in-memory clock */
  }
}

export const now = () => Date.now() + offset;
