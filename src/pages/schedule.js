// Schedule: a planner for one day (a column per clinician) or one week (a column per
// clinician inside each day). Visits are coloured by type, move by drag, change length
// from their bottom edge, and free time books on click. The URL carries the day and view
// (#/schedule/2026-12-10/week), so links can be shared and back / forward work.
import { gsap } from 'gsap';
import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db, loadAppointments, appointmentsLoaded } from '../core/store.js';
import { LIVE } from '../config.js';
import { now } from '../core/clock.js';
import { reduced } from '../core/anim.js';
import { time, date, longDay, shortDay, weekday, weekdayLong, dayKey, fromDayKey, atTime, startOfDay, addDays, sameDay, daysBetween, minutesOfDay, pct, plural, initials, MIN } from '../core/format.js';
import { apptsOn, endOf, patient, clinician, fullName, hoursFor, capacityMins, isOpen, nextWorkingDay, toRebook, nextOpenSlot } from '../core/select.js';
import { pendingReminders, sendReminders, sendBlock, saveAppointment, conflicts, ensureConversation } from '../core/ops.js';
import { avatar, empty, stat } from '../core/ui.js';
import { STATUS, TYPE_COLOR, TYPE_MINS, REMINDER_STATE } from '../data/defs.js';
import { download, toCSV } from '../core/download.js';
import { openDrawer } from '../ui/overlay.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { newAppointment, apptDrawer } from '../ui/forms.js';

const SCALE = { day: 2, week: 0.8 }; // pixels per minute
const SNAP = 5; // minutes
const MOVABLE = new Set(['booked', 'confirmed']);
const SIZABLE = new Set(['booked', 'confirmed', 'arrived', 'in_consult']);
const TYPE_ORDER = Object.keys(TYPE_COLOR);
const busy = (a) => a.status !== 'cancelled' && a.status !== 'no_show';
const live = (a) => a.status !== 'cancelled';

// Kept between visits to the page: the view and the filters. The day comes from the URL.
let day = null;
let view = 'day';
let showCancelled = false;
const hidden = new Set();

/** Open this week with only one clinician showing (Reports links here from its clinician table). */
export function weekFor(clinicianId) {
  hidden.clear();
  db().clinicians.forEach((c) => c.id !== clinicianId && hidden.add(c.id));
  location.hash = `#/schedule/${dayKey(startOfDay(now()))}/week`;
}

const hourLabel = (h) => (h % 24 === 0 ? '12 AM' : h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isTyping = (el) => el instanceof Element && !!el.closest('input, textarea, select, [contenteditable="true"]');
const mondayOf = (t) => {
  const dow = new Date(t).getDay();
  return addDays(startOfDay(t), dow === 0 ? -6 : 1 - dow);
};
function stepDay(from, dir) {
  let d = addDays(from, dir);
  for (let i = 0; i < 7 && !isOpen(d); i++) d = addDays(d, dir);
  return d;
}
function parseDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null;
  const t = fromDayKey(s);
  return Number.isFinite(t) && dayKey(t) === s ? t : null;
}
/** The days a week view shows: Monday to Sunday, without days the clinic is closed and empty. */
function weekDays(t) {
  const mon = mondayOf(t);
  const all = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  const open = all.filter((d) => isOpen(d) || apptsOn(d).some(busy));
  return open.length ? open : all.slice(0, 5);
}
/** Whole hours that cover opening times and every visit drawn, in minutes of the day. */
function bounds(days, list) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const d of days) {
    const h = hoursFor(d);
    if (!h) continue;
    lo = Math.min(lo, minutesOfDay(h.open));
    hi = Math.max(hi, minutesOfDay(h.close) || 24 * 60);
  }
  for (const a of list) {
    lo = Math.min(lo, minutesOfDay(a.start));
    hi = Math.max(hi, Math.min(24 * 60, minutesOfDay(a.start) + a.dur));
  }
  if (!Number.isFinite(lo)) [lo, hi] = [8 * 60, 18 * 60];
  return { lo: Math.floor(lo / 60) * 60, hi: Math.ceil(hi / 60) * 60 };
}
/** Side-by-side lanes for visits that overlap in one column. */
function pack(list) {
  const out = new Map();
  let group = [];
  let lanes = [];
  let groupEnd = 0;
  const flush = () => {
    for (const a of group) out.get(a.id).lanes = lanes.length;
    group = [];
    lanes = [];
  };
  for (const a of [...list].sort((x, y) => x.start - y.start || y.dur - x.dur)) {
    const end = a.start + a.dur * MIN;
    if (group.length && a.start >= groupEnd) flush();
    let lane = lanes.findIndex((e) => e <= a.start);
    if (lane < 0) lane = lanes.push(end) - 1;
    else lanes[lane] = end;
    out.set(a.id, { lane, lanes: 1 });
    group.push(a);
    groupEnd = Math.max(groupEnd, end);
  }
  flush();
  return out;
}
function markOf(a) {
  let m = null;
  if (a.status === 'confirmed') m = ['check', 'ok', 'Confirmed'];
  else if (a.status === 'booked' && a.reminder) {
    m = {
      failed: ['alert', 'bad', 'Reminder not delivered'],
      reschedule: ['refresh', 'ask', 'Wants to reschedule'],
      read: ['checks', 'read', 'Reminder read'],
      delivered: ['checks', '', 'Reminder delivered'],
      sent: ['check', '', 'Reminder sent'],
      confirmed: ['check', 'ok', 'Confirmed'],
    }[a.reminder.state];
  }
  return m ? { label: m[2], html: html`<span class="cal-blk__mark ${m[1] ? `is-${m[1]}` : ''}" aria-hidden="true">${icon(m[0], 11)}</span>` } : null;
}

export default {
  mount(root, params = {}) {
    read(params);
    root.innerHTML = String(html`
      <section class="stats" data-anim data-region="stats"></section>
      <section class="card card--flush plan" data-anim>
        <header class="plan__head">
          <div class="plan__heading" data-region="heading"></div>
          <div class="plan__nav">
            <div class="plan__step">
              <button type="button" class="btn btn--sm btn--icon" data-action="sch-prev">${icon('chevL', 16)}</button>
              <button type="button" class="btn btn--sm" data-action="sch-today">Today</button>
              <button type="button" class="btn btn--sm btn--icon" data-action="sch-next">${icon('chevR', 16)}</button>
            </div>
            <span class="plan__pick">
              <button type="button" class="btn btn--sm btn--icon" data-action="sch-pick" aria-label="Go to a date">${icon('calendar', 16)}</button>
              <input type="date" class="plan__date" data-change="sch-date" tabindex="-1" aria-hidden="true" aria-label="Go to a date" />
            </span>
            <button type="button" class="btn btn--sm btn--icon" data-action="sch-export" aria-label="Download what is shown as a spreadsheet" title="Download as CSV">${icon('download', 16)}</button>
            <div class="seg seg--sm" role="group" aria-label="View">
              <button type="button" class="seg__btn" data-action="sch-view" data-v="day">Day</button>
              <button type="button" class="seg__btn" data-action="sch-view" data-v="week">Week</button>
            </div>
          </div>
        </header>
        <div class="plan__filters">
          <div class="cfilters" role="group" aria-label="Show clinicians" data-region="filters"></div>
          <label class="check-row small plan__toggle"><span class="switch"><input type="checkbox" data-change="sch-cancelled" ${showCancelled ? 'checked' : ''} /><span></span></span>Show cancelled <span class="cfilter__n" data-region="cancelled"></span></label>
        </div>
        <div data-region="grid"></div>
        <footer class="plan__foot" data-region="legend"></footer>
      </section>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);
    const canonical = () => `#/schedule/${dayKey(day)}/${view}`;
    if (location.hash !== canonical()) history.replaceState(null, '', canonical());

    let G = { lo: 480, hi: 1080, px: SCALE.day }; // geometry of the grid on screen
    let focus = true; // scroll to the useful part of the day on the next paint
    let slide = 0; // direction of the last step, for the grid's slide
    let first = true;

    const range = () => (view === 'day' ? [day] : weekDays(day));
    const shown = () => db().clinicians.filter((c) => !hidden.has(c.id));
    const visits = (days) => days.flatMap((d) => apptsOn(d));

    // Live: the bootstrap holds only part of the visits. The shown day (with the next working day, which a tile counts) or week
    // is fetched once; after a failure there is no new try until the range changes or Try again is pressed, so it can't loop or
    // repeat the toast. A failed range shows a failure block, never the part of its visits the browser happens to hold.
    let asked = '';
    let failed = false;
    const span = () => (view === 'day' ? { from: day, to: addDays(nextWorkingDay(day), 1) } : { from: mondayOf(day), to: addDays(mondayOf(day), 7) });
    const waiting = () => LIVE && !failed && !appointmentsLoaded(span());
    const broken = () => LIVE && failed && !appointmentsLoaded(span());
    function loadShown() {
      const p = span();
      const key = `${p.from}-${p.to}`;
      if (!LIVE) return;
      if (appointmentsLoaded(p)) {
        asked = ''; // a failure belongs to the range that failed: coming back to it later asks again
        failed = false;
        return;
      }
      if (asked === key) return;
      asked = key;
      failed = false;
      loadAppointments(p).then(
        () => asked === key && (asked = ''),
        () => {
          if (asked !== key) return;
          failed = true;
          toast("Couldn't load older visits. Try again.", { tone: 'warn' });
          refresh();
        },
      );
    }

    // ---- To rebook: patients who need a new time --------------------------------------
    function openRebook() {
      const t = now();
      const list = toRebook(t);
      const why = (x) => {
        const a = x.a;
        const at = `${shortDay(a.start)}, ${time(a.start)}`;
        if (x.kind === 'asked') return html`<span class="rebook__why is-asked">${icon('refresh', 12)} Tapped Reschedule</span> on the reminder for ${at}`;
        if (x.kind === 'missed') return html`<span class="rebook__why is-missed">${icon('flag', 12)} Missed</span> ${at}`;
        return html`<span class="rebook__why">${icon('x', 12)} Cancelled</span> ${at}`;
      };
      // Someone who can't make their time rarely wants another one the same day: offer from tomorrow.
      const from = addDays(startOfDay(t), 1);
      const rows = list.map((x) => {
        const a = x.a;
        const p = patient(a.patientId);
        const c = clinician(a.clinicianId);
        const slot = nextOpenSlot(a.clinicianId, from, a.dur || TYPE_MINS[a.type] || 15);
        return html`<li class="rebook">
          ${avatar(fullName(p), 'sm', p.id)}
          <div class="rebook__main">
            <a class="rebook__name" href="#/patients/${p.id}">${fullName(p)}</a>
            <div class="rebook__line">${why(x)} · ${a.type} with ${c.short}</div>
            <div class="rebook__slot">${slot ? html`${icon('clock', 12)} Next free with ${c.short}: <b>${shortDay(slot)}, ${time(slot)}</b>` : html`${icon('clock', 12)} Nothing free with ${c.short} in the next two weeks`}</div>
          </div>
          <div class="rebook__acts">
            <button type="button" class="btn btn--sm btn--primary" data-action="rb-book" data-id="${a.id}" data-kind="${x.kind}" data-at="${slot || ''}">${icon('calendarPlus', 14)} ${x.kind === 'asked' ? 'Move' : 'Book'}</button>
            ${p.consent === 'opted_out' ? '' : html`<button type="button" class="btn btn--sm btn--ghost btn--icon" data-action="rb-msg" data-pid="${p.id}" aria-label="Message ${p.first} on WhatsApp" title="Message on WhatsApp">${icon('wa', 15)}</button>`}
          </div>
        </li>`;
      });
      const m = openDrawer({
        title: 'To rebook',
        sub: list.length ? `${plural(list.length, 'patient')} need a new time and have nothing booked yet.` : '',
        body: list.length ? html`<ul class="rebooks">${rows}</ul>` : empty('Nobody to rebook', 'Patients who tap Reschedule, miss a visit or cancel one show up here until they are booked again.', 'calendar'),
        handlers: {
          click: {
            'rb-book': (el) => {
              const a = db().appointments.find((x) => x.id === el.dataset.id);
              const at = Number(el.dataset.at) || null;
              m.close();
              if (!a) return;
              // Asked to reschedule: move the visit they have. Missed or cancelled: book a new one.
              if (el.dataset.kind === 'asked') newAppointment({ editId: a.id, ...(at ? { start: at } : {}) });
              else newAppointment({ patientId: a.patientId, clinicianId: a.clinicianId, type: a.type, ...(at ? { start: at } : {}) });
            },
            'rb-msg': (el) => {
              m.close();
              location.hash = `#/inbox/${ensureConversation(el.dataset.pid)}`;
            },
          },
        },
      });
    }

    // ---- Export: what is on screen, as a run sheet --------------------------------------
    function exportShown() {
      const days = range();
      const list = visits(days)
        .filter((a) => !hidden.has(a.clinicianId) && (showCancelled || a.status !== 'cancelled'))
        .sort((a, b) => a.start - b.start || clinician(a.clinicianId).name.localeCompare(clinician(b.clinicianId).name));
      const rows = [
        ['Date', 'Start', 'End', 'Clinician', 'Room', 'Patient', 'Phone', 'Visit', 'Reason', 'Status', 'Reminder'],
        ...list.map((a) => {
          const p = patient(a.patientId);
          const c = clinician(a.clinicianId);
          return [dayKey(a.start), time(a.start), time(a.start + a.dur * MIN), c.name, c.room, fullName(p), p?.phone || '', a.type, a.reason || '', STATUS[a.status]?.label || a.status, a.reminder ? REMINDER_STATE[a.reminder.state]?.label || a.reminder.state : ''];
        }),
      ];
      const name = view === 'day' ? `schedule-${dayKey(day)}.csv` : `schedule-week-${dayKey(days[0])}.csv`;
      download(name, toCSV(rows), 'text/csv;charset=utf-8');
      toast(`Downloaded ${plural(list.length, 'visit')}`);
    }

    // ---- Navigation: every step goes through the URL, the router calls update() ----
    function go(d, v = view) {
      const target = `#/schedule/${dayKey(startOfDay(d))}/${v}`;
      if (location.hash !== target) location.hash = target;
    }
    const step = (dir) => go(view === 'day' ? stepDay(day, dir) : addDays(day, dir * 7));

    // ---- Page header, stats, heading, filters ----
    function header() {
      const next = nextWorkingDay(now());
      const pending = pendingReminders(next).length;
      let sub = 'Clinic closed';
      if (view === 'day') {
        const h = hoursFor(day);
        if (h) sub = `Open ${time(h.open)} – ${time(h.close)}`;
      } else {
        const open = weekDays(day).filter((d) => isOpen(d));
        if (open.length) sub = `Open ${weekday(open[0])} to ${weekday(open[open.length - 1])}`;
      }
      setHeader({
        title: 'Schedule',
        sub,
        actions: html`<button type="button" class="btn" data-action="sch-rebook" title="Patients who need a new time">${icon('refresh', 16)} To rebook${(() => {
          const n = toRebook().length;
          return n ? html`<span class="btn__count">${n}</span>` : '';
        })()}</button><button type="button" class="btn btn--wa" data-action="sch-remind" ${pending ? '' : 'disabled'}>${icon('send', 16)} ${
          pending ? `Remind ${shortDay(next)} · ${pending}` : `Reminders sent for ${shortDay(next)}`
        }</button><button type="button" class="btn btn--primary" data-action="sch-new">${icon('calendarPlus', 16)} New appointment</button>`,
      });
    }

    function stats() {
      const days = range();
      const list = visits(days).filter(live);
      const cap = days.reduce((s, d) => s + db().clinicians.reduce((x, c) => x + capacityMins(d, c.id), 0), 0);
      const booked = list.filter(busy).reduce((s, a) => s + a.dur, 0);
      const slot = db().clinic.slotMins || 15;
      const open = Math.max(0, Math.floor((cap - booked) / slot));
      const seen = list.filter((a) => a.status === 'done').length;
      const missed = list.filter((a) => a.status === 'no_show').length;
      const week = view === 'week';
      let ahead;
      if (week) {
        const up = list.filter((a) => a.start > now() && (a.status === 'booked' || a.status === 'confirmed'));
        const ok = up.filter((a) => a.status === 'confirmed').length;
        ahead = { label: 'Confirmed ahead', n: ok, of: up.length, note: `${ok} of ${plural(up.length, 'upcoming visit')}` };
      } else {
        const next = nextWorkingDay(day);
        const nl = apptsOn(next).filter(live);
        const ok = nl.filter((a) => a.status === 'confirmed').length;
        ahead = { label: `Confirmed for ${shortDay(next)}`, n: ok, of: nl.length, note: `${ok} of ${plural(nl.length, 'visit')}` };
      }
      setHTML(R('stats'), [
        stat({ label: week ? 'Visits this week' : 'Visits', ico: 'calendar', tone: 'indigo', value: list.length, count: list.length, note: `${seen} seen · ${plural(missed, 'no-show')}` }),
        stat({ label: 'Booked capacity', ico: 'activity', tone: 'violet', value: pct(cap ? booked / cap : 0), count: cap ? Math.round((booked / cap) * 100) : 0, suffix: '%', note: `${Math.round(booked / 60)} of ${Math.round(cap / 60)} clinic hours`, meter: cap ? booked / cap : 0 }),
        stat({ label: 'Open slots', ico: 'clock', tone: 'amber', value: open, count: open, note: `${slot}-minute slots left` }),
        stat({ label: ahead.label, ico: 'check', tone: 'green', value: pct(ahead.of ? ahead.n / ahead.of : 0), count: ahead.of ? Math.round((ahead.n / ahead.of) * 100) : 0, suffix: '%', note: ahead.note, meter: ahead.of ? ahead.n / ahead.of : 0 }),
      ]);
    }

    function heading() {
      const t = now();
      const days = range();
      const list = visits(days).filter(live);
      let when = '';
      let title;
      let sub;
      if (view === 'day') {
        const diff = daysBetween(t, day);
        when = ['Yesterday', 'Today', 'Tomorrow'][diff + 1] || '';
        title = longDay(day);
        const all = db().clinicians;
        const working = all.filter((c) => hoursFor(day, c.id)).length;
        sub = isOpen(day) ? `${plural(list.length, 'visit')} · ${working} of ${all.length} clinicians working` : 'The clinic is closed';
      } else {
        const w = Math.round(daysBetween(mondayOf(t), mondayOf(day)) / 7);
        when = ['Last week', 'This week', 'Next week'][w + 1] || '';
        title = `${date(days[0])} – ${date(days[days.length - 1])}`;
        sub = `${plural(list.length, 'visit')} over ${plural(days.length, 'day')}`;
      }
      setHTML(
        R('heading'),
        html`<h2 class="plan__title">${title}${when ? html`<span class="plan__when ${when === 'Today' || when === 'This week' ? 'is-now' : ''}">${when}</span>` : ''}</h2><p class="plan__sub">${sub}</p>`,
      );
      const unit = view === 'day' ? 'day' : 'week';
      root.querySelector('[data-action="sch-prev"]').setAttribute('aria-label', `Previous ${unit}`);
      root.querySelector('[data-action="sch-next"]').setAttribute('aria-label', `Next ${unit}`);
      root.querySelector('[data-change="sch-date"]').value = dayKey(day);
      root.querySelectorAll('[data-action="sch-view"]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.v === view);
        b.setAttribute('aria-pressed', String(b.dataset.v === view));
      });
    }

    function filters() {
      const box = R('filters');
      const had = box.contains(document.activeElement) ? document.activeElement.dataset.id || 'all' : null;
      const list = visits(range());
      const counted = list.filter(live);
      setHTML(box, [
        db().clinicians.map((c) => {
          const n = counted.filter((a) => a.clinicianId === c.id).length;
          const off = view === 'day' && !hoursFor(day, c.id);
          const on = !hidden.has(c.id);
          return html`<button type="button" class="cfilter ${on ? 'is-on' : ''} ${off ? 'is-off' : ''}" style="--c:var(--clin-${c.color})" data-action="sch-clin" data-id="${c.id}" aria-pressed="${String(on)}" title="${c.name}${off ? ' is not working' : ''}"><span class="cfilter__dot"></span>${c.short}<span class="cfilter__n">${off ? 'Off' : n}</span></button>`;
        }),
        hidden.size ? html`<button type="button" class="cfilter-all" data-action="sch-all" data-id="all">Show all</button>` : '',
      ]);
      const cancelled = list.length - counted.length;
      setHTML(R('cancelled'), cancelled ? String(cancelled) : '');
      R('cancelled').hidden = !cancelled;
      if (had) (box.querySelector(`[data-id="${had}"]`) || box.querySelector('.cfilter'))?.focus();
    }

    function legend() {
      const vis = new Set(shown().map((c) => c.id));
      const types = [...new Set(visits(range()).filter((a) => live(a) && vis.has(a.clinicianId)).map((a) => a.type))].sort((x, y) => TYPE_ORDER.indexOf(x) - TYPE_ORDER.indexOf(y));
      const touch = matchMedia('(pointer: coarse)').matches;
      setHTML(
        R('legend'),
        html`${types.length ? html`<div class="legend">${types.map((k) => html`<span><i style="background:${TYPE_COLOR[k] || 'var(--gray)'}"></i>${k}</span>`)}</div>` : ''}
          <div class="cal-key">
            <span><i class="cal-key__sw is-arrived"></i>Waiting</span>
            <span><i class="cal-key__sw is-in_consult"></i>In consult</span>
            <span><i class="cal-key__sw is-done"></i>Seen</span>
            <span><i class="cal-key__sw is-no_show"></i>No-show</span>
            <span><span class="cal-blk__mark is-ok">${icon('check', 11)}</span>Confirmed</span>
            <span><span class="cal-blk__mark is-read">${icon('checks', 11)}</span>Reminder read</span>
          </div>
          <p class="cal-hint">${
            touch
              ? 'Press and hold a visit to move it. Tap free time to book.'
              : html`Drag a visit to move it, or drag its bottom edge to change its length. Click free time to book. Keys: <kbd>←</kbd> <kbd>→</kbd> step, <kbd>T</kbd> today, <kbd>D</kbd> day, <kbd>W</kbd> week.`
          }</p>`,
      );
    }

    // ---- The grid ----
    function block(a, lane, Y, px) {
      const p = patient(a.patientId);
      const end = a.start + a.dur * MIN;
      const h = Math.max(a.dur * px - 2, view === 'day' ? 14 : 5);
      const size = h < 30 ? 'is-xs' : h < 46 ? 'is-sm' : '';
      const mark = markOf(a);
      const name = fullName(p);
      const st = STATUS[a.status]?.label || a.status;
      const note = MOVABLE.has(a.status) ? a.type : `${a.type} · ${st}`;
      const label = `${name}, ${time(a.start)} to ${time(end)}, ${a.type}, ${st}${mark && mark.label !== st ? `, ${mark.label}` : ''}`;
      return html`<button type="button" class="cal-blk is-${a.status} ${size}" ${MOVABLE.has(a.status) ? 'data-move' : ''} data-action="sch-open" data-id="${a.id}" style="top:${Y(minutesOfDay(a.start))}px;height:${h.toFixed(1)}px;--c:${TYPE_COLOR[a.type] || 'var(--gray)'};--lane:${lane.lane};--lanes:${lane.lanes}" aria-label="${label}" ${view === 'week' ? html`title="${label}"` : ''}>
        <span class="cal-blk__row"><span class="cal-blk__name">${name}</span>${size === 'is-xs' ? html`<span class="cal-blk__at">${time(a.start)}</span>` : ''}${mark ? mark.html : ''}</span>
        ${size === 'is-xs' ? '' : html`<span class="cal-blk__time">${time(a.start)} – ${time(end)}${size === 'is-sm' ? ` · ${a.type}` : ''}</span>`}
        ${size ? '' : html`<span class="cal-blk__type">${note}</span>`}
        ${SIZABLE.has(a.status) ? html`<span class="cal-blk__grip" data-grip></span>` : ''}
      </button>`;
    }

    function planner(days, clins) {
      const t = now();
      const px = SCALE[view];
      const all = visits(days);
      const list = all.filter((a) => showCancelled || live(a));
      const { lo, hi } = bounds(days, list);
      G = { lo, hi, px };
      const Y = (m) => ((m - lo) * px).toFixed(1);
      const n = days.length * clins.length;
      const minW = view === 'day' ? 176 : Math.max(26, Math.ceil(150 / clins.length));
      const cols = `var(--gutter) repeat(${n}, minmax(${minW}px, 1fr))`;
      const tNow = minutesOfDay(t);
      const nowIn = days.some((d) => sameDay(d, t)) && tNow >= lo && tNow <= hi;
      const hours = [];
      for (let hr = lo / 60; hr < hi / 60; hr++) hours.push(hr);

      const head =
        view === 'day'
          ? html`<div class="cal-corner"></div>${clins.map((c) => {
              const cap = capacityMins(day, c.id);
              const mine = all.filter((a) => a.clinicianId === c.id);
              const load = cap ? Math.min(1, mine.filter(busy).reduce((s, a) => s + a.dur, 0) / cap) : 0;
              return html`<div class="cal-who">${avatar(c.name, 'sm', c.id)}<div class="cal-who__txt">
                <span class="cal-who__name">${c.name}</span>
                <span class="cal-who__meta">${cap ? `${plural(mine.filter(live).length, 'visit')} · ${pct(load)} booked` : 'Not working'}</span>
                ${cap ? html`<span class="cal-who__bar"><span style="width:${(load * 100).toFixed(0)}%;background:var(--clin-${c.color})"></span></span>` : ''}
              </div></div>`;
            })}`
          : html`<div class="cal-corner" style="grid-row:span ${clins.length > 1 ? 2 : 1}"></div>
              ${days.map((d) => {
                const mine = all.filter((a) => sameDay(a.start, d) && !hidden.has(a.clinicianId));
                const k = mine.filter(live).length;
                const cap = clins.reduce((sum, c) => sum + capacityMins(d, c.id), 0);
                const load = cap ? Math.min(1, mine.filter(busy).reduce((sum, a) => sum + a.dur, 0) / cap) : 0;
                return html`<button type="button" class="cal-dayhead ${sameDay(d, t) ? 'is-today' : ''}" style="grid-column:span ${clins.length}" data-action="sch-day" data-d="${d}" aria-label="Open ${longDay(d)}, ${plural(k, 'visit')}, ${pct(load)} booked">
                  <span class="cal-dayhead__dow">${weekday(d)}</span><span class="cal-dayhead__num">${new Date(d).getDate()}</span><span class="cal-dayhead__n">${isOpen(d) ? html`${plural(k, 'visit')}<b>${pct(load)} booked</b>` : 'Closed'}</span>
                  ${cap ? html`<span class="cal-dayhead__load" aria-hidden="true"><i style="width:${(load * 100).toFixed(0)}%"></i></span>` : ''}
                </button>`;
              })}
              ${clins.length > 1 ? days.map((d) => clins.map((c, i) => html`<div class="cal-sub ${i === 0 ? 'is-daystart' : ''} ${hoursFor(d, c.id) ? '' : 'is-off'}" title="${c.name}"><i style="background:var(--clin-${c.color})"></i>${initials(c.name)}</div>`)) : ''}`;

      const columns = days.map((d) => {
        const today = sameDay(d, t);
        const past = startOfDay(d) < startOfDay(t) || (today && tNow >= hi);
        return clins.map((c, i) => {
          const h = hoursFor(d, c.id);
          const mine = list.filter((a) => a.clinicianId === c.id && sameDay(a.start, d));
          const lanes = pack(mine);
          const close = h ? minutesOfDay(h.close) || 24 * 60 : 0;
          return html`<div class="cal-col ${view === 'week' && i === 0 ? 'is-daystart' : ''} ${h ? '' : 'is-off'} ${today ? 'is-today' : ''}" data-action="sch-slot" data-clin="${c.id}" data-day="${d}">
            ${h
              ? html`${minutesOfDay(h.open) > lo ? html`<span class="cal-closed" style="top:0;height:${Y(minutesOfDay(h.open))}px"></span>` : ''}
                  ${close < hi ? html`<span class="cal-closed" style="top:${Y(close)}px;bottom:0"></span>` : ''}
                  ${h.lunch ? html`<span class="cal-lunch" style="top:${Y(minutesOfDay(h.lunch[0]))}px;height:${(((h.lunch[1] - h.lunch[0]) / MIN) * px).toFixed(1)}px">${view === 'day' ? 'Lunch' : ''}</span>` : ''}`
              : html`<div class="cal-off">${view === 'day' ? html`<span>${isOpen(d) ? `${c.short} is not working` : 'Clinic closed'}</span>` : ''}</div>`}
            ${past ? html`<span class="cal-past" style="top:0;bottom:0"></span>` : today && nowIn ? html`<span class="cal-past" style="top:0;height:${Y(tNow)}px"></span>` : ''}
            ${mine.map((a) => block(a, lanes.get(a.id), Y, px))}
            ${today && nowIn ? html`<span class="cal-now" style="top:${Y(tNow)}px"></span>` : ''}
          </div>`;
        });
      });

      return html`<div class="cal cal--${view}" style="--px:${px}px">
        <div class="cal-scroll" data-region="scroll">
          <div class="cal-inner" style="min-width:calc(var(--gutter) + ${n * minW}px)">
            <div class="cal-head" style="grid-template-columns:${cols}">${head}</div>
            <div class="cal-body" data-region="body" style="grid-template-columns:${cols};height:${((hi - lo) * px).toFixed(0)}px">
              <div class="cal-gutter" aria-hidden="true">${hours.map((hr) => html`<span style="top:${Y(hr * 60)}px">${hourLabel(hr)}</span>`)}${
                nowIn ? html`<span class="cal-nowtag" style="top:${Y(tNow)}px">${time(t)}</span>` : ''
              }</div>
              ${columns}
            </div>
          </div>
        </div>
      </div>`;
    }

    function grid() {
      const old = R('scroll');
      const keep = old && !focus ? { top: old.scrollTop, left: old.scrollLeft } : null;
      const clins = shown();
      let content;
      if (!clins.length) {
        content = empty('No clinicians shown', 'Turn a clinician back on to see their visits.', 'users', html`<button type="button" class="btn btn--sm" data-action="sch-all">Show all clinicians</button>`);
      } else if (waiting()) {
        content = empty('Loading visits…', '', 'calendar');
      } else if (broken()) {
        content = empty("Couldn't load older visits.", '', 'alert', html`<button type="button" class="btn btn--sm" data-action="sch-retry">Try again</button>`);
      } else if (view === 'day' && !isOpen(day) && !apptsOn(day).some(live)) {
        const next = stepDay(day, 1);
        content = empty(`The clinic is closed on ${weekdayLong(day)}`, 'Nothing can be booked on this day.', 'calendar', html`<button type="button" class="btn btn--sm" data-action="sch-goto" data-d="${next}">Go to ${shortDay(next)}</button>`);
      } else content = planner(range(), clins);
      setHTML(R('grid'), content);

      const sc = R('scroll');
      if (sc) {
        if (keep) {
          sc.scrollTop = keep.top;
          sc.scrollLeft = keep.left;
        } else {
          const t = now();
          const m = minutesOfDay(t);
          const todayCol = sc.querySelector('.cal-col.is-today');
          let top;
          if (todayCol && m >= G.lo && m <= G.hi) top = (m - G.lo) * G.px - 120;
          else {
            const opens = range().map((d) => hoursFor(d)).filter(Boolean).map((h) => minutesOfDay(h.open));
            top = opens.length ? (Math.min(...opens) - G.lo) * G.px - 8 : 0;
          }
          sc.scrollTop = Math.max(0, top);
          sc.scrollLeft = view === 'week' && todayCol ? Math.max(0, todayCol.offsetLeft - sc.querySelector('.cal-gutter').offsetWidth - 8) : 0;
        }
        if (!reduced()) {
          if (first) {
            gsap.from(sc.querySelectorAll('.cal-blk'), { scaleY: 0, opacity: 0, transformOrigin: '50% 0%', duration: 0.42, ease: 'power3.out', stagger: { amount: 0.35 }, delay: 0.12, clearProps: 'transform,opacity' });
          } else if (slide) {
            gsap.fromTo(sc.querySelector('.cal-inner'), { x: slide * 28, opacity: 0 }, { x: 0, opacity: 1, duration: 0.3, ease: 'power2.out', clearProps: 'transform,opacity' });
          }
        }
      }
      focus = false;
      slide = 0;
      first = false;
    }

    function render() {
      loadShown();
      header();
      stats();
      heading();
      filters();
      grid();
      legend();
    }

    // ---- Free time: hover ghost and click to book ----
    // Free time snaps to the booking form's grid: slot-length steps from opening time.
    function slotAt(col, clientY) {
      const rect = col.getBoundingClientRect();
      const m = clamp(G.lo + (clientY - rect.top) / G.px, G.lo, G.hi - 1);
      const d = Number(col.dataset.day);
      const clin = col.dataset.clin;
      const h = hoursFor(d, clin);
      const slot = (db().clinic.slotMins || 15) * MIN;
      const raw = atTime(d, Math.floor(m / 60), Math.floor(m % 60));
      const cell = h && raw >= h.open ? h.open + Math.floor((raw - h.open) / slot) * slot : raw;
      // A visit can end inside the slot: start where it ends, so free time you can see can be booked.
      let start = cell;
      for (const a of apptsOn(d)) if (a.clinicianId === clin && busy(a) && endOf(a) > cell && endOf(a) <= raw) start = Math.max(start, endOf(a));
      const at = { start, clin, d, why: '', room: 0 };
      if (!h) at.why = isOpen(d) ? `${clinician(clin)?.short || 'This clinician'} is not working on ${weekdayLong(d)}.` : 'The clinic is closed that day.';
      else if (start < h.open || start >= h.close) at.why = 'That time is outside opening hours.';
      else if (h.lunch && start >= h.lunch[0] && start < h.lunch[1]) at.why = 'That time is the lunch break.';
      else if (start < now()) at.why = 'That time has already passed.';
      else if (conflicts({ clinicianId: clin, start, dur: SNAP }).length) at.why = 'That time is already booked.';
      else {
        const stops = apptsOn(d).filter((a) => a.clinicianId === clin && busy(a) && a.start > start).map((a) => a.start);
        if (h.lunch && h.lunch[0] > start) stops.push(h.lunch[0]);
        stops.push(h.close);
        at.room = Math.min(slot, Math.min(...stops) - start) / MIN;
      }
      return at;
    }
    function hideGhost() {
      R('body')?.querySelector('.cal-ghost')?.classList.remove('is-on');
    }
    function onHover(e) {
      if (drag || e.pointerType === 'touch') return;
      const col = e.target instanceof Element ? e.target.closest('.cal-col') : null;
      const body = R('body');
      if (!col || !body || e.target.closest('.cal-blk')) return hideGhost();
      const at = slotAt(col, e.clientY);
      if (at.why) return hideGhost();
      let g = body.querySelector('.cal-ghost');
      if (!g) {
        g = document.createElement('div');
        g.className = 'cal-ghost';
        g.setAttribute('aria-hidden', 'true');
        g.innerHTML = '<span></span>';
        body.appendChild(g);
      }
      g.style.left = `${col.offsetLeft + 3}px`;
      g.style.width = `${col.offsetWidth - 6}px`;
      g.style.top = `${((minutesOfDay(at.start) - G.lo) * G.px).toFixed(1)}px`;
      g.style.height = `${Math.max(at.room * G.px - 2, 6).toFixed(1)}px`;
      g.firstChild.textContent = `+ ${time(at.start)}`;
      g.classList.add('is-on');
    }

    // ---- Drag a visit to move it, or its bottom edge to change its length ----
    let drag = null;
    let drop = null;
    let loop = 0;
    let suppress = false; // swallow the click that ends a drag
    let stale = false; // the store changed during a drag: repaint when it ends

    function onDown(e) {
      suppress = false;
      if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const el = e.target instanceof Element ? e.target.closest('.cal-blk') : null;
      if (!el || !root.contains(el)) return;
      const a = db().appointments.find((x) => x.id === el.dataset.id);
      if (!a) return;
      const mode = e.target.closest('[data-grip]') ? 'size' : el.hasAttribute('data-move') ? 'move' : null;
      if (!mode) return;
      const col = el.closest('.cal-col');
      const pointer = G.lo + (e.clientY - col.getBoundingClientRect().top) / G.px;
      drag = { mode, a: { ...a }, el, col, id: e.pointerId, touch: e.pointerType !== 'mouse', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, grab: pointer - minutesOfDay(a.start), started: false };
      if (drag.touch) drag.timer = setTimeout(begin, 380);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', stop);
      window.addEventListener('touchmove', holdTouch, { passive: false });
    }
    function onMove(e) {
      if (!drag || e.pointerId !== drag.id) return;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!drag.started) {
        const dist = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0);
        if (drag.touch) {
          if (dist > 8) stop(); // the finger is scrolling, not holding
          return;
        }
        if (dist < 4) return;
        begin();
      }
      track();
    }
    function holdTouch(e) {
      if (drag?.started) e.preventDefault();
    }
    function begin() {
      if (!drag || drag.started || !drag.el.isConnected) return stop();
      clearTimeout(drag.timer);
      drag.started = true;
      hideGhost();
      if (drag.mode === 'move') drag.el.classList.add('is-lifted');
      drag.el.closest('.cal')?.classList.add(drag.mode === 'move' ? 'is-moving' : 'is-sizing');
      drop = document.createElement('div');
      drop.className = 'cal-drop';
      drop.setAttribute('aria-hidden', 'true');
      drop.style.setProperty('--c', TYPE_COLOR[drag.a.type] || 'var(--gray)');
      drop.innerHTML = '<span class="cal-drop__tag"></span>';
      R('body').appendChild(drop);
      if (drag.touch) navigator.vibrate?.(8);
      track();
      loop = requestAnimationFrame(autoScroll);
    }
    function verdict(a, clin, d, start, dur) {
      const h = hoursFor(d, clin);
      const end = start + dur * MIN;
      if (!h) return isOpen(d) ? `${clinician(clin)?.short || 'They'} isn't working` : 'Clinic closed';
      if (start < h.open || end > h.close) return 'Outside opening hours';
      if (h.lunch && start < h.lunch[1] && end > h.lunch[0]) return 'Runs into lunch';
      if (drag.mode === 'move' && start < now()) return 'That time has passed';
      const clash = conflicts({ clinicianId: clin, start, dur, ignoreId: a.id })[0];
      if (clash) {
        const p = patient(clash.patientId);
        return `Clashes with ${p ? `${p.first} ${p.last[0]}.` : 'another visit'}`;
      }
      return '';
    }
    function track() {
      const body = R('body');
      if (!drag?.started || !body || !drop) return;
      const { a } = drag;
      if (drag.mode === 'move') {
        const hit = document.elementFromPoint(drag.x, drag.y);
        const col = hit instanceof Element ? hit.closest('.cal-col') : null;
        if (col && body.contains(col)) drag.col = col;
      }
      const col = drag.col;
      const m = G.lo + (drag.y - col.getBoundingClientRect().top) / G.px;
      const d = Number(col.dataset.day);
      const clin = col.dataset.clin;
      let start = a.start;
      let dur = a.dur;
      if (drag.mode === 'move') {
        const sm = clamp(Math.round((m - drag.grab) / SNAP) * SNAP, G.lo, G.hi - a.dur);
        start = atTime(d, Math.floor(sm / 60), sm % 60);
      } else {
        const from = minutesOfDay(a.start);
        dur = clamp(Math.round(m / SNAP) * SNAP, from + SNAP, G.hi) - from;
      }
      const same = start === a.start && dur === a.dur && clin === a.clinicianId;
      const why = same ? '' : verdict(a, clin, d, start, dur);
      Object.assign(drag, { clin, day: d, start, dur, why, same });

      const end = start + dur * MIN;
      const top = (minutesOfDay(start) - G.lo) * G.px;
      drop.style.left = `${col.offsetLeft + 2}px`;
      drop.style.width = `${col.offsetWidth - 4}px`;
      drop.style.top = `${top.toFixed(1)}px`;
      drop.style.height = `${Math.max(dur * G.px - 2, 6).toFixed(1)}px`;
      drop.classList.toggle('is-bad', !!why);
      drop.classList.toggle('is-low', top < 34);
      drop.classList.toggle('is-end', col.offsetLeft + 220 > body.offsetWidth);
      let tag;
      if (why) tag = why;
      else if (drag.mode === 'size') tag = `${dur} min · ends ${time(end)}`;
      else {
        const parts = [];
        if (clin !== a.clinicianId) parts.push(clinician(clin)?.short);
        if (!sameDay(start, a.start)) parts.push(weekday(start));
        parts.push(`${time(start)} – ${time(end)}`);
        tag = parts.join(' · ');
      }
      drop.firstChild.textContent = tag;
    }
    function autoScroll() {
      if (!drag?.started) return;
      const sc = R('scroll');
      if (sc) {
        const r = sc.getBoundingClientRect();
        const headH = sc.querySelector('.cal-head')?.offsetHeight || 0;
        const gutter = sc.querySelector('.cal-gutter')?.offsetWidth || 0;
        const top = Math.max(r.top + headH, 0);
        const bottom = Math.min(r.bottom, innerHeight);
        const left = r.left + gutter;
        const right = Math.min(r.right, innerWidth);
        const E = 44;
        const speed = (dist) => Math.ceil(((E - clamp(dist, 0, E)) / E) * 16);
        let dy = 0;
        let dx = 0;
        if (drag.y < top + E) dy = -speed(drag.y - top);
        else if (drag.y > bottom - E) dy = speed(bottom - drag.y);
        if (drag.mode === 'move') {
          if (drag.x < left + E) dx = -speed(drag.x - left);
          else if (drag.x > right - E) dx = speed(right - drag.x);
        }
        if (dx || dy) {
          const before = sc.scrollTop;
          sc.scrollTop += dy;
          sc.scrollLeft += dx;
          // The grid is at its end but runs past the window: scroll the page instead.
          if (dy && sc.scrollTop === before && (dy > 0 ? r.bottom > innerHeight : r.top < 0)) window.scrollBy(0, dy);
          track();
        }
      }
      loop = requestAnimationFrame(autoScroll);
    }
    function stop() {
      if (!drag) return;
      clearTimeout(drag.timer);
      cancelAnimationFrame(loop);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('touchmove', holdTouch);
      drag.el.classList.remove('is-lifted');
      drag.el.closest('.cal')?.classList.remove('is-moving', 'is-sizing');
      drop?.remove();
      drop = null;
      drag = null;
      if (stale) {
        stale = false;
        refresh();
      }
    }
    function onUp(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      stop();
      if (!d.started) return; // a plain click: the drawer opens as usual
      suppress = true;
      setTimeout(() => (suppress = false), 0);
      if (d.same) return;
      const p = patient(d.a.patientId);
      if (d.why) {
        toast(`${d.why}${d.why.endsWith('.') ? '' : '.'} ${p?.first || 'The visit'} was not ${d.mode === 'move' ? 'moved' : 'changed'}.`, { tone: 'warn' });
        return;
      }
      if (d.mode === 'move') {
        const { undo } = saveAppointment({ start: d.start, clinicianId: d.clin }, d.a.id);
        const when = sameDay(d.start, now()) ? time(d.start) : `${shortDay(d.start)}, ${time(d.start)}`;
        const who = d.clin !== d.a.clinicianId ? ` with ${clinician(d.clin)?.short}` : '';
        const reset = d.a.reminder || d.a.status === 'confirmed' ? ' Their reminder was reset.' : '';
        toast(`Moved ${p?.first || 'the visit'} to ${when}${who}.${reset}`, { undo });
      } else {
        const { undo } = saveAppointment({ start: d.a.start, clinicianId: d.a.clinicianId, dur: d.dur }, d.a.id);
        toast(`${p ? `${p.first}'s visit` : 'The visit'} now ends at ${time(d.a.start + d.dur * MIN)}.`, { undo });
      }
    }
    const onClickCapture = (e) => {
      if (!suppress) return;
      suppress = false;
      e.stopPropagation();
      e.preventDefault();
    };
    const onMenu = (e) => {
      if (drag) e.preventDefault(); // a long press must not open the context menu
    };

    const onKey = (e) => {
      if (drag && e.key === 'Escape') {
        e.preventDefault();
        if (drag.started) suppress = true;
        stop();
        return;
      }
      if (drag || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || document.querySelector('.overlay, .popover')) return;
      const k = e.key.toLowerCase();
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
      } else if (k === 't') go(now());
      else if (k === 'd' && view !== 'day') go(day, 'day');
      else if (k === 'w' && view !== 'week') go(day, 'week');
    };

    const off = onAll({
      click: {
        'sch-new': () => newAppointment(),
        'sch-rebook': () => openRebook(),
        'sch-export': () => exportShown(),
        'sch-remind': () => {
          const why = sendBlock('reminder');
          if (why) return toast(why, { tone: 'warn' });
          const n = sendReminders(nextWorkingDay(now()));
          if (n) toast(`Sending ${plural(n, 'reminder')} on WhatsApp`);
        },
        'sch-prev': () => step(-1),
        'sch-next': () => step(1),
        'sch-today': () => go(now()),
        'sch-view': (el) => go(day, el.dataset.v),
        'sch-pick': () => {
          const input = root.querySelector('[data-change="sch-date"]');
          try {
            input.showPicker();
          } catch {
            input.focus();
            input.click();
          }
        },
        'sch-clin': (el) => {
          if (hidden.has(el.dataset.id)) hidden.delete(el.dataset.id);
          else hidden.add(el.dataset.id);
          filters();
          grid();
          legend();
        },
        'sch-all': () => {
          hidden.clear();
          filters();
          grid();
          legend();
        },
        'sch-retry': () => {
          asked = '';
          failed = false;
          render();
        },
        'sch-day': (el) => go(Number(el.dataset.d), 'day'),
        'sch-goto': (el) => go(Number(el.dataset.d)),
        'sch-open': (el) => apptDrawer(el.dataset.id),
        'sch-slot': (el, e) => {
          const at = slotAt(el, e.clientY);
          if (at.why) return toast(at.why, { tone: 'warn' });
          newAppointment({ clinicianId: at.clin, start: at.start });
        },
      },
      change: {
        'sch-date': (el) => {
          const d = parseDay(el.value);
          if (d != null) go(d);
        },
        'sch-cancelled': (el) => {
          showCancelled = el.checked;
          grid();
          legend();
        },
      },
    });
    root.addEventListener('pointerdown', onDown);
    root.addEventListener('pointermove', onHover);
    root.addEventListener('pointerleave', hideGhost);
    root.addEventListener('click', onClickCapture, true);
    root.addEventListener('contextmenu', onMenu);
    document.addEventListener('keydown', onKey);

    function refresh() {
      if (drag) {
        stale = true;
        return;
      }
      loadShown(); // a refused save reloads the bootstrap, which forgets what was fetched
      header();
      stats();
      heading();
      filters();
      grid();
      legend();
    }

    render();
    // Keep the now line and the shaded past current while today is on screen.
    const timer = setInterval(() => {
      if (!drag && range().some((d) => sameDay(d, now()))) grid();
    }, 60_000);

    return {
      update(p) {
        if (drag) stop();
        const was = { day, view };
        read(p);
        if (location.hash !== canonical()) history.replaceState(null, '', canonical());
        slide = view === was.view ? Math.sign(day - was.day) : 0;
        focus = true;
        render();
      },
      refresh,
      unmount() {
        if (drag) stop();
        asked = ''; // a load still on its way says nothing once the page is gone
        clearInterval(timer);
        off();
        root.removeEventListener('pointerdown', onDown);
        root.removeEventListener('pointermove', onHover);
        root.removeEventListener('pointerleave', hideGhost);
        root.removeEventListener('click', onClickCapture, true);
        root.removeEventListener('contextmenu', onMenu);
        document.removeEventListener('keydown', onKey);
      },
    };
  },
};

function read(p = {}) {
  day = parseDay(p.date) ?? startOfDay(now());
  if (p.view === 'day' || p.view === 'week') view = p.view;
}
