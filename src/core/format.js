import { LOCALE } from '../config.js';

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

const fmt = (opts) => new Intl.DateTimeFormat(LOCALE, opts);
const F = {
  time: fmt({ hour: 'numeric', minute: '2-digit' }),
  date: fmt({ month: 'short', day: 'numeric' }),
  dateY: fmt({ month: 'short', day: 'numeric', year: 'numeric' }),
  weekday: fmt({ weekday: 'short' }),
  weekdayLong: fmt({ weekday: 'long' }),
  short: fmt({ weekday: 'short', month: 'short', day: 'numeric' }),
  long: fmt({ weekday: 'long', month: 'long', day: 'numeric' }),
  monthYear: fmt({ month: 'short', year: 'numeric' }),
};

export const time = (t) => F.time.format(t);
export const date = (t) => F.date.format(t);
export const dateY = (t) => F.dateY.format(t);
export const weekday = (t) => F.weekday.format(t);
export const weekdayLong = (t) => F.weekdayLong.format(t);
export const shortDay = (t) => F.short.format(t);
export const longDay = (t) => F.long.format(t);
export const monthYear = (t) => F.monthYear.format(t);

export const startOfDay = (t) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
export const addDays = (t, n) => {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
};
export const atTime = (day, h, m = 0) => {
  const d = new Date(day);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};
export const sameDay = (a, b) => startOfDay(a) === startOfDay(b);
export const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);
export const minutesOfDay = (t) => {
  const d = new Date(t);
  return d.getHours() * 60 + d.getMinutes();
};
const pad = (n) => String(n).padStart(2, '0');
/** YYYY-MM-DD in local time (also the value format of <input type=date>). */
export const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const fromDayKey = (s) => {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getTime();
};
export const hhmm = (t) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const parseHHMM = (s) => {
  const [h, m] = String(s).split(':').map(Number);
  return { h: h || 0, m: m || 0 };
};
/** datetime-local value */
export const localInput = (t) => `${dayKey(t)}T${hhmm(t)}`;

export function chatTime(t, now) {
  if (sameDay(t, now)) return time(t);
  const d = daysBetween(t, now);
  if (d === 1) return 'Yesterday';
  if (d > 1 && d < 7) return weekday(t);
  return date(t);
}

export function dayLabel(t, now) {
  const d = daysBetween(now, t);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  if (d > 1 && d < 7) return weekdayLong(t);
  return dateY(t);
}

export function rel(t, now) {
  const diff = now - t;
  const m = Math.round(Math.abs(diff) / MIN);
  if (m < 1) return 'just now';
  if (diff > 0) {
    if (m < 60) return `${m} min ago`;
    if (m < 60 * 12 && sameDay(t, now)) return `${Math.round(m / 60)} h ago`;
    const d = daysBetween(t, now);
    if (d === 0) return time(t);
    if (d === 1) return 'yesterday';
    if (d < 7) return `${d} days ago`;
    return date(t);
  }
  if (m < 60) return `in ${m} min`;
  if (m < 60 * 24) return `in ${Math.round(m / 60)} h`;
  return date(t);
}

export const num = (n) => new Intl.NumberFormat(LOCALE).format(Math.round(n || 0));
export const pct = (x, d = 0) => `${((Number.isFinite(x) ? x : 0) * 100).toFixed(d)}%`;
export function dur(ms) {
  const m = Math.max(0, Math.round(ms / MIN));
  const h = Math.floor(m / 60);
  if (h >= 24) return `${Math.floor(h / 24)} d ${h % 24} h`;
  return h ? `${h} h ${m % 60} min` : `${m} min`;
}
export const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

export function ageYears(dob, now) {
  const b = new Date(dob);
  const n = new Date(now);
  let y = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) y--;
  return y;
}
export function age(dob, now) {
  const y = ageYears(dob, now);
  if (y >= 2) return `${y} y`;
  const b = new Date(dob);
  const n = new Date(now);
  const months = (n.getFullYear() - b.getFullYear()) * 12 + n.getMonth() - b.getMonth() - (n.getDate() < b.getDate() ? 1 : 0);
  return `${Math.max(0, months)} mo`;
}

export const initials = (name) =>
  String(name)
    .replace(/^(Dr\.|Nurse)\s+/, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

export function hue(str) {
  let h = 7;
  for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

export const phoneDigits = (p) => String(p).replace(/\D/g, '');
export const slug = (s) =>
  String(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
