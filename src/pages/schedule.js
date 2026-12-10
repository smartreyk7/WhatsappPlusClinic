import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, longDay, shortDay, dayKey, fromDayKey, atTime, startOfDay, addDays, sameDay, minutesOfDay, parseHHMM, pct, plural } from '../core/format.js';
import { apptsOn, patient, fullName, hoursFor, capacityMins, isOpen, nextWorkingDay } from '../core/select.js';
import { pendingReminders, sendReminders, sendBlock } from '../core/ops.js';
import { avatar, empty, stat } from '../core/ui.js';
import { STATUS } from '../data/defs.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { newAppointment, apptDrawer } from '../ui/forms.js';

const PX = 1.5; // pixels per minute
// Visible hours of the day grid: at least 08:00–18:00, widened in setBounds() to cover
// the clinic's opening hours and any visit on the day, so nothing is drawn off the grid.
let START_H = 8;
let END_H = 18;
let HEIGHT = (END_H - START_H) * 60 * PX;

function setBounds(visits) {
  let lo = 8 * 60;
  let hi = 18 * 60;
  for (const h of db().clinic.hours) {
    if (h.closed) continue;
    const o = parseHHMM(h.open);
    const c = parseHHMM(h.close);
    lo = Math.min(lo, o.h * 60 + o.m);
    hi = Math.max(hi, c.h * 60 + c.m);
  }
  for (const a of visits) {
    lo = Math.min(lo, minutesOfDay(a.start));
    hi = Math.max(hi, Math.min(24 * 60, minutesOfDay(a.start) + a.dur));
  }
  START_H = Math.max(0, Math.floor(lo / 60));
  END_H = Math.min(24, Math.ceil(hi / 60));
  HEIGHT = (END_H - START_H) * 60 * PX;
}

let day = null;
let view = 'day';
let showCancelled = false;
const hidden = new Set();

const y = (t) => ((minutesOfDay(t) - START_H * 60) * PX).toFixed(1);
const hourLabel = (h) => (h === 0 ? '12 AM' : h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`);
const mondayOf = (t) => {
  const dow = new Date(t).getDay();
  return addDays(startOfDay(t), dow === 0 ? -6 : 1 - dow);
};
function stepDay(from, dir) {
  let d = addDays(from, dir);
  for (let i = 0; i < 7 && !isOpen(d); i++) d = addDays(d, dir);
  return d;
}

export default {
  mount(root) {
    if (day == null) day = startOfDay(now());
    root.innerHTML = String(html`
      <section class="stats" data-anim data-region="stats"></section>
      <section class="card card--flush" data-anim>
        <div class="toolbar">
          <div class="row tight">
            <button type="button" class="btn btn--sm btn--icon" data-action="sch-prev" aria-label="Previous">${icon('chevL', 16)}</button>
            <button type="button" class="btn btn--sm" data-action="sch-today">Today</button>
            <button type="button" class="btn btn--sm btn--icon" data-action="sch-next" aria-label="Next">${icon('chevR', 16)}</button>
          </div>
          <h2 class="sched-toolbar__date" data-region="date-label"></h2>
          <input type="date" class="input input--sm" style="width:auto" data-change="sch-date" aria-label="Go to date" />
          <span class="grow"></span>
          <div class="row wrap tight" data-region="chips"></div>
          <label class="check-row small"><span class="switch"><input type="checkbox" data-change="sch-cancelled" ${showCancelled ? 'checked' : ''} /><span></span></span>Show cancelled</label>
          <div class="seg seg--sm" data-region="views"></div>
        </div>
        <div data-region="grid"></div>
      </section>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);
    let firstPaint = true;

    function header() {
      const t = now();
      const next = nextWorkingDay(t);
      const pending = pendingReminders(next).length;
      const list = apptsOn(day).filter((a) => a.status !== 'cancelled');
      setHeader({
        title: 'Schedule',
        sub: view === 'day' ? `${longDay(day)} · ${plural(list.length, 'visit')}` : `Week of ${shortDay(mondayOf(day))}`,
        actions: html`<button type="button" class="btn btn--wa" data-action="sch-remind" ${pending ? '' : 'disabled'}>${icon('send', 16)} ${
          pending ? `Remind ${shortDay(next)} · ${pending}` : `Reminders sent for ${shortDay(next)}`
        }</button><button type="button" class="btn btn--primary" data-action="sch-new">${icon('calendarPlus', 16)} New appointment</button>`,
      });
    }

    function stats() {
      const list = apptsOn(day).filter((a) => a.status !== 'cancelled');
      const cap = db().clinicians.reduce((s, c) => s + capacityMins(day, c.id), 0);
      const booked = list.filter((a) => a.status !== 'no_show').reduce((s, a) => s + a.dur, 0);
      const slot = db().clinic.slotMins || 15;
      const open = Math.max(0, Math.floor((cap - booked) / slot));
      const next = nextWorkingDay(day);
      const nextList = apptsOn(next).filter((a) => a.status !== 'cancelled');
      const confirmed = nextList.filter((a) => a.status === 'confirmed').length;
      const seen = list.filter((a) => a.status === 'done').length;
      const missed = list.filter((a) => a.status === 'no_show').length;
      setHTML(R('stats'), [
        stat({ label: 'Visits', ico: 'calendar', tone: 'indigo', value: list.length, count: list.length, note: `${seen} seen · ${missed} no-shows` }),
        stat({ label: 'Booked capacity', ico: 'activity', tone: 'violet', value: pct(cap ? booked / cap : 0), count: cap ? Math.round((booked / cap) * 100) : 0, suffix: '%', note: `${Math.round(booked / 60)} of ${Math.round(cap / 60)} clinic hours`, meter: cap ? booked / cap : 0 }),
        stat({ label: 'Open slots', ico: 'clock', tone: 'amber', value: open, count: open, note: `${slot}-minute slots left` }),
        stat({
          label: `Confirmed for ${shortDay(next)}`,
          ico: 'check',
          tone: 'green',
          value: pct(nextList.length ? confirmed / nextList.length : 0),
          count: nextList.length ? Math.round((confirmed / nextList.length) * 100) : 0,
          suffix: '%',
          note: `${confirmed} of ${nextList.length} visits`,
          meter: nextList.length ? confirmed / nextList.length : 0,
        }),
      ]);
    }

    function controls() {
      setHTML(R('date-label'), view === 'day' ? longDay(day) : `${shortDay(mondayOf(day))} – ${shortDay(addDays(mondayOf(day), 5))}`);
      root.querySelector('[data-change="sch-date"]').value = dayKey(day);
      setHTML(
        R('chips'),
        db().clinicians.map(
          (c) =>
            html`<button type="button" class="chip chip--sm ${hidden.has(c.id) ? '' : 'is-active'}" data-action="sch-clin" data-id="${c.id}" aria-pressed="${String(!hidden.has(c.id))}"><span class="chip__dot" style="background:var(--clin-${c.color})"></span>${c.short}</button>`,
        ),
      );
      setHTML(
        R('views'),
        [
          ['day', 'Day'],
          ['week', 'Week'],
        ].map(([k, l]) => html`<button type="button" class="seg__btn ${view === k ? 'is-active' : ''}" data-action="sch-view" data-v="${k}">${l}</button>`),
      );
    }

    function dayGrid() {
      const t = now();
      const cols = db().clinicians.filter((c) => !hidden.has(c.id));
      if (!cols.length) return empty('No clinicians selected', 'Turn at least one clinician back on above.', 'users');
      const list = apptsOn(day).filter((a) => showCancelled || a.status !== 'cancelled');
      setBounds(list);
      const hours = Array.from({ length: END_H - START_H }, (_, i) => START_H + i);
      const showNow = sameDay(day, t) && minutesOfDay(t) >= START_H * 60 && minutesOfDay(t) <= END_H * 60;

      const block = (a, c) => {
        const p = patient(a.patientId);
        const h = a.dur * PX;
        const color = a.status === 'no_show' ? 'var(--red)' : `var(--clin-${c.color})`;
        return html`<button type="button" class="appt appt--${a.status}${h < 34 ? ' appt--short' : ''}" style="top:${y(a.start)}px;height:${Math.max(h - 2, 18)}px;--c:${color}" data-action="sch-open" data-id="${a.id}" title="${fullName(p)} · ${time(a.start)} · ${a.type} · ${STATUS[a.status].label}">
          <span class="appt__name">${fullName(p)}</span><span class="appt__meta">${time(a.start)} · ${a.type}</span>
        </button>`;
      };
      return html`<div class="sched-day" style="--cols:${cols.length}">
        <div class="sched-day__scroll" data-region="scroll">
          <div class="sched-day__inner">
            <div class="sched-day__head">
              <div></div>
              ${cols.map((c) => {
                const cap = capacityMins(day, c.id);
                const booked = list.filter((a) => a.clinicianId === c.id && a.status !== 'cancelled' && a.status !== 'no_show').reduce((s, a) => s + a.dur, 0);
                const load = cap ? Math.min(1, booked / cap) : 0;
                return html`<div class="sched-colhead">${avatar(c.name, 'sm', c.id)}<div class="grow">
                  <div class="sched-colhead__name ellipsis">${c.name}</div>
                  <div class="sched-colhead__meta ellipsis">${cap ? `${c.room} · ${pct(load)} booked` : 'Not working'}</div>
                  ${cap ? html`<div class="bar"><span style="width:${(load * 100).toFixed(0)}%;background:var(--clin-${c.color})"></span></div>` : ''}
                </div></div>`;
              })}
            </div>
            <div class="sched-day__grid" style="height:${HEIGHT}px">
              <div class="sched-gutter">${hours.map((h) => html`<span style="top:${(h - START_H) * 60 * PX}px">${hourLabel(h)}</span>`)}</div>
              ${cols.map((c) => {
                const h = hoursFor(day, c.id);
                if (!h) return html`<div class="sched-col is-off"></div>`;
                return html`<div class="sched-col" data-action="sch-slot" data-clin="${c.id}" title="Click an empty time to book">
                  <div class="sched-break" style="top:0;height:${y(h.open)}px"></div>
                  <div class="sched-break" style="top:${y(h.close)}px;height:${(HEIGHT - Number(y(h.close))).toFixed(1)}px"></div>
                  ${h.lunch ? html`<div class="sched-break" style="top:${y(h.lunch[0])}px;height:${(60 * PX).toFixed(1)}px">Lunch</div>` : ''}
                  ${list.filter((a) => a.clinicianId === c.id).map((a) => block(a, c))}
                </div>`;
              })}
              ${showNow ? html`<div class="now-line" style="top:${y(t)}px"><span>${time(t)}</span></div>` : ''}
            </div>
          </div>
        </div>
      </div>`;
    }

    function weekGrid() {
      const t = now();
      const monday = mondayOf(day);
      const days = Array.from({ length: 6 }, (_, i) => addDays(monday, i));
      const cols = db().clinicians.filter((c) => !hidden.has(c.id));
      if (!cols.length) return empty('No clinicians selected', 'Turn at least one clinician back on above.', 'users');
      return html`<div class="week"><table class="table">
        <thead><tr><th>Clinician</th>${days.map((d) => html`<th class="${sameDay(d, t) ? 'is-today' : ''}">${shortDay(d)}</th>`)}</tr></thead>
        <tbody>${cols.map(
          (c) => html`<tr>
            <td><div class="row">${avatar(c.name, 'sm', c.id)}<div class="col"><span class="strong">${c.short}</span><span class="muted small">${c.role}</span></div></div></td>
            ${days.map((d) => {
              const cap = capacityMins(d, c.id);
              const list = apptsOn(d).filter((a) => a.clinicianId === c.id && a.status !== 'cancelled');
              const load = cap ? Math.min(1, list.reduce((s, a) => s + a.dur, 0) / cap) : 0;
              return html`<td><button type="button" class="week__cell ${sameDay(d, t) ? 'is-today' : ''} ${cap ? '' : 'is-off'}" data-action="sch-day" data-d="${d}">
                <b class="tnum">${cap ? list.length : '—'}</b><span class="muted small">${cap ? `${pct(load)} booked` : 'Off'}</span>
                ${cap ? html`<span class="bar"><span style="width:${(load * 100).toFixed(0)}%;background:var(--clin-${c.color})"></span></span>` : ''}
              </button></td>`;
            })}
          </tr>`,
        )}</tbody>
      </table></div>`;
    }

    function grid() {
      const old = R('scroll');
      const top = old ? old.scrollTop : null;
      setHTML(R('grid'), view === 'day' ? dayGrid() : weekGrid());
      const sc = R('scroll');
      if (!sc) return;
      if (top != null && !firstPaint) sc.scrollTop = top;
      else {
        const t = now();
        const focus = sameDay(day, t) ? Number(y(t)) - 140 : 0;
        sc.scrollTop = Math.max(0, focus);
      }
      firstPaint = false;
    }

    function render() {
      header();
      stats();
      controls();
      grid();
    }
    const go = (d) => {
      day = startOfDay(d);
      firstPaint = true;
      render();
    };

    const off = onAll({
      click: {
        'sch-new': () => newAppointment(),
        'sch-remind': () => {
          const why = sendBlock('reminder');
          if (why) return toast(why, { tone: 'warn' });
          const n = sendReminders(nextWorkingDay(now()));
          if (n) toast(`Sending ${plural(n, 'reminder')} on WhatsApp`);
        },
        'sch-prev': () => go(view === 'day' ? stepDay(day, -1) : addDays(day, -7)),
        'sch-next': () => go(view === 'day' ? stepDay(day, 1) : addDays(day, 7)),
        'sch-today': () => go(now()),
        'sch-view': (el) => {
          view = el.dataset.v;
          firstPaint = true;
          render();
        },
        'sch-clin': (el) => {
          if (hidden.has(el.dataset.id)) hidden.delete(el.dataset.id);
          else hidden.add(el.dataset.id);
          controls();
          grid();
        },
        'sch-day': (el) => {
          view = 'day';
          go(Number(el.dataset.d));
        },
        'sch-open': (el) => apptDrawer(el.dataset.id),
        'sch-slot': (el, e) => {
          const rect = el.getBoundingClientRect();
          const mins = START_H * 60 + Math.floor((e.clientY - rect.top) / PX / 15) * 15;
          const start = atTime(day, Math.floor(mins / 60), mins % 60);
          const h = hoursFor(day, el.dataset.clin);
          if (!h || start < h.open || start >= h.close) return toast('That time is outside opening hours.', { tone: 'warn' });
          if (start < now()) return toast('That time has already passed.', { tone: 'warn' });
          newAppointment({ clinicianId: el.dataset.clin, start });
        },
      },
      change: {
        'sch-date': (el) => {
          if (el.value) go(fromDayKey(el.value));
        },
        'sch-cancelled': (el) => {
          showCancelled = el.checked;
          grid();
        },
      },
    });

    render();
    const timer = setInterval(() => view === 'day' && grid(), 60_000);
    return {
      refresh: () => {
        header();
        stats();
        grid();
      },
      unmount() {
        clearInterval(timer);
        off();
      },
    };
  },
};
