import { DEMO_DAY_START } from '../config.js';

// Demo clock: starts at DEMO_DAY_START today and then runs in real time.
let offset = 0;

export function initClock() {
  const d = new Date();
  d.setHours(DEMO_DAY_START.h, DEMO_DAY_START.m, 0, 0);
  offset = d.getTime() - Date.now();
}

export const now = () => Date.now() + offset;
