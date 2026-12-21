import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db, loadAppointments, appointmentsLoaded } from '../core/store.js';
import { LIVE } from '../config.js';
import { now } from '../core/clock.js';
import { date, dateY, dayKey, startOfDay, addDays, parseHHMM, atTime, time, weekday, weekdayLong, pct, num, dur, DAY } from '../core/format.js';
import { capacityMins, medianReplyMins, waitingOnUs, lastAt } from '../core/select.js';
import { avatar, stat, pill, empty } from '../core/ui.js';
import { SOURCES, LABELS } from '../data/defs.js';
import { growCharts } from '../core/anim.js';
import { download, toCSV } from '../core/download.js';
import { lineChart, columns, heatmap, segBar, tip, labelStep, HEAT_STEPS } from '../ui/charts.js';
import { setHeader } from '../ui/shell.js';
import { openModal, openPopover } from '../ui/overlay.js';
import { toast } from '../ui/toast.js';
import { weekFor } from './schedule.js';
import { inboxSearch } from './inbox.js';

// Kept between visits: the period and how the clinician table is sorted.
let weeks = 12;
let sort = { key: 'visits', dir: -1 };

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first, as in the Schedule
const DAY_NAME = (dow) => weekdayLong(new Date(2024, 0, 7 + dow)); // 7 Jan 2024 was a Sunday
const DAY_SHORT = (dow) => weekday(new Date(2024, 0, 7 + dow));
const hourName = (h) => time(atTime(startOfDay(now()), h, 0)).replace(':00', '');
const hourShort = (h) => (h === 12 ? '12p' : h > 12 ? `${h - 12}p` : `${h}a`);
const CHANNEL_ICON = { whatsapp: 'wa', phone: 'phone', online: 'globe', walk_in: 'door' };
const C = { seen: 'var(--primary)', missed: 'var(--red)', toCome: 'var(--primary-soft)', toComeInk: 'color-mix(in srgb, var(--primary) 32%, transparent)', with: 'var(--wa)', without: 'var(--muted)' };

function mondayOf(t) {
  const dow = new Date(t).getDay();
  return addDays(startOfDay(t), dow === 0 ? -6 : 1 - dow);
}
const attended = (a) => a.status === 'done' || a.status === 'no_show';
const reminded = (a) => !!a.reminder && a.reminder.state !== 'failed';
function rateOf(list) {
  const att = list.filter(attended);
  const missed = att.filter((a) => a.status === 'no_show').length;
  return { att: att.length, missed, rate: att.length ? missed / att.length : 0 };
}
const minsOf = (s) => {
  const p = parseHHMM(s);
  return p.h * 60 + p.m;
};

// ---- The numbers ----------------------------------------------------------------------
// The period is whole calendar weeks, Monday to Sunday, ending with this week so far.
// Comparisons use the same stretch of time one period earlier, and only when the data reaches back that far.

const period = (t) => {
  const start = addDays(mondayOf(t), -(weeks - 1) * 7);
  return { start, prevStart: addDays(start, -weeks * 7) };
};

function compute() {
  const t = now();
  const { start, prevStart } = period(t);
  const span = t - start;
  const all = db().appointments;
  // Live: the browser holds only the visits this period needs, so the first visit ever comes from the server.
  const earliest = LIVE ? (db().meta.firstVisitAt ?? Infinity) : all.reduce((m, a) => Math.min(m, a.start), Infinity);
  const past = all.filter((a) => a.start >= start && a.start < t && a.status !== 'cancelled');
  const prev = all.filter((a) => a.start >= prevStart && a.start < prevStart + span && a.status !== 'cancelled');
  const hasPrev = earliest <= prevStart + DAY && prev.length > 0;
  const weeksSoFar = span / (7 * DAY);

  const weekly = Array.from({ length: weeks }, (_, w) => {
    const ws = addDays(start, w * 7);
    const we = addDays(ws, 7);
    const booked = all.filter((a) => a.start >= ws && a.start < we && a.status !== 'cancelled');
    const done = booked.filter((a) => a.start < t);
    const seen = done.filter((a) => a.status === 'done').length;
    const missed = done.filter((a) => a.status === 'no_show').length;
    return {
      start: ws,
      current: t < we,
      label: t < we ? 'This week' : date(ws),
      title: t < we ? 'This week so far' : `Week of ${date(ws)}`,
      booked: booked.length,
      seen,
      missed,
      toCome: booked.length - seen - missed, // later this week, or today and not finished yet
      rem: rateOf(done.filter(reminded)),
      non: rateOf(done.filter((a) => !reminded(a))),
      all: rateOf(done),
    };
  });

  const withRem = rateOf(past.filter(reminded));
  const withoutRem = rateOf(past.filter((a) => !reminded(a)));

  // Every reminder for a visit in the period, including visits later cancelled after a Reschedule reply.
  const sent = all.filter((a) => a.start >= start && a.start < t && a.reminder);
  const count = (...states) => sent.filter((a) => states.includes(a.reminder.state)).length;
  const funnel = {
    sent: sent.length,
    delivered: count('delivered', 'read', 'confirmed', 'reschedule'),
    read: count('read', 'confirmed', 'reschedule'),
    confirmed: count('confirmed'),
    reschedule: count('reschedule'),
    failed: count('failed'),
  };

  const seenList = past.filter((a) => a.status === 'done');
  const byType = {};
  seenList.forEach((a) => (byType[a.type] = (byType[a.type] || 0) + 1));
  const ranked = Object.entries(byType).sort((a, b) => b[1] - a[1]);
  const mix = ranked.slice(0, 6).map(([label, value]) => ({ label, value }));
  const rest = ranked.slice(6);
  if (rest.length) mix.push({ label: `Other (${rest.length} types)`, value: rest.reduce((s, [, v]) => s + v, 0), other: true });

  // Busiest hours: seen visits by weekday and starting hour, against the clinic's opening hours.
  const clinicHours = db().clinic.hours;
  const openDays = WEEK_ORDER.filter((d) => !clinicHours[d]?.closed);
  const lo = Math.floor(Math.min(...openDays.map((d) => minsOf(clinicHours[d].open))) / 60);
  const hi = Math.ceil(Math.max(...openDays.map((d) => minsOf(clinicHours[d].close))) / 60);
  const hours = Array.from({ length: Math.max(0, hi - lo) }, (_, i) => lo + i);
  const dayCount = {};
  for (let d = start; d < t; d = addDays(d, 1)) dayCount[new Date(d).getDay()] = (dayCount[new Date(d).getDay()] || 0) + 1;
  const nowDow = new Date(t).getDay();
  const nowMins = new Date(t).getHours() * 60 + new Date(t).getMinutes();
  const heat = openDays.map((dow) => {
    const o = minsOf(clinicHours[dow].open);
    const c = minsOf(clinicHours[dow].close);
    const lunch = o < 750 && c > 810 ? [750, 810] : null; // 12:30–1:30, as in the Schedule
    return hours.map((h) => {
      const s = h * 60;
      const e = s + 60;
      let open = Math.max(0, Math.min(e, c) - Math.max(s, o));
      if (lunch) open -= Math.max(0, Math.min(e, lunch[1]) - Math.max(s, lunch[0]));
      const v = seenList.filter((a) => new Date(a.start).getDay() === dow && new Date(a.start).getHours() === h).length;
      const perWeek = dayCount[dow] ? v / dayCount[dow] : 0;
      return { dow, h, v, perWeek, open, closed: open <= 0, now: dow === nowDow && nowMins >= Math.max(s, o) && nowMins < Math.min(e, c) };
    });
  });
  const openCells = heat.flat().filter((c) => !c.closed);
  const busiest = openCells.reduce((m, c) => (!m || c.v > m.v ? c : m), null);
  const quietest = openCells.filter((c) => c.open >= 60).reduce((m, c) => (!m || c.perWeek < m.perWeek ? c : m), null);

  const sources = Object.entries(SOURCES)
    .map(([key, s]) => ({ key, label: s.label, value: past.filter((a) => a.source === key).length }))
    .sort((a, b) => b.value - a.value);

  const throughToday = addDays(startOfDay(t), 1);
  const days = [];
  for (let d = start; d < throughToday; d = addDays(d, 1)) days.push(d);
  const clinicians = db().clinicians.map((c) => {
    const mine = past.filter((a) => a.clinicianId === c.id);
    const cap = days.reduce((s, d) => s + capacityMins(d, c.id), 0);
    const mins = all.filter((a) => a.clinicianId === c.id && a.start >= start && a.start < throughToday && a.status !== 'cancelled').reduce((s, a) => s + a.dur, 0);
    const delays = mine.filter((a) => a.status === 'done' && a.delay != null);
    return {
      c,
      visits: mine.filter((a) => a.status === 'done').length,
      util: cap ? mins / cap : 0,
      noShow: rateOf(mine).rate,
      delay: delays.length ? delays.reduce((s, a) => s + a.delay, 0) / delays.length : 0,
    };
  });

  const convs = db().conversations;
  const open = convs.filter((c) => c.status === 'open');
  const waiting = open.filter(waitingOnUs);
  const labels = Object.entries(LABELS)
    .map(([k, d]) => ({ key: k, label: d.label, tone: d.tone, value: open.filter((c) => c.labels.includes(k)).length }))
    .filter((x) => x.value)
    .sort((a, b) => b.value - a.value);

  return {
    t,
    start,
    weeksSoFar,
    hasPrev,
    weekly,
    seen: seenList.length,
    prevSeen: prev.filter((a) => a.status === 'done').length,
    rate: rateOf(past),
    prevRate: rateOf(prev),
    withRem,
    withoutRem,
    funnel,
    mix,
    hours,
    openDays,
    heat,
    busiest,
    quietest,
    sources,
    clinicians,
    inbox: {
      median: medianReplyMins(),
      waiting: waiting.length,
      withPatient: open.length - waiting.length,
      resolved: convs.filter((c) => c.status === 'resolved').length,
      oldest: waiting.length ? t - Math.min(...waiting.map(lastAt)) : 0,
      labels,
    },
  };
}

function reminderNote() {
  const r = db().reminders;
  if (!r?.enabled) return 'Automatic reminders are switched off in Settings.';
  const h = r.first || 24;
  const when = h === 24 ? 'the day before' : h % 24 === 0 ? `${h / 24} days before` : `${h} hours before`;
  const at = h >= 24 && r.sendAt ? ` at ${time(atTime(startOfDay(now()), parseHHMM(r.sendAt).h, parseHHMM(r.sendAt).m))}` : '';
  const nudge = r.nudge?.enabled ? `, and a nudge ${r.nudge.hours} ${r.nudge.hours === 1 ? 'hour' : 'hours'} before for anyone who hasn't confirmed` : '';
  return `Reminders go out ${when}${at}${r.askConfirm ? ' with Confirm and Reschedule buttons' : ''}${nudge}.`;
}

// ---- Tables: the same numbers for the Details view and the CSV files -------------------

const share = (v, total) => pct(total ? v / total : 0, 1);
const TABLES = {
  weekly: (d) => ({
    title: 'Weekly summary',
    head: ['Week starting', 'Booked', 'Seen', 'Missed', 'Still to come', 'No-show rate', 'No-show rate with a reminder', 'No-show rate without a reminder'],
    rows: d.weekly.map((w) => [dayKey(w.start), w.booked, w.seen, w.missed, w.toCome, pct(w.all.rate, 1), pct(w.rem.rate, 1), pct(w.non.rate, 1)]),
  }),
  noshow: (d) => ({
    title: 'No-show rate by week',
    head: ['Week starting', 'Visits with a reminder', 'Missed', 'No-show rate', 'Visits without a reminder', 'Missed', 'No-show rate'],
    rows: [
      ...d.weekly.map((w) => [w.current ? `${dayKey(w.start)} (so far)` : dayKey(w.start), w.rem.att, w.rem.missed, pct(w.rem.rate, 1), w.non.att, w.non.missed, pct(w.non.rate, 1)]),
      ['All weeks', d.withRem.att, d.withRem.missed, pct(d.withRem.rate, 1), d.withoutRem.att, d.withoutRem.missed, pct(d.withoutRem.rate, 1)],
    ],
  }),
  funnel: (d) => {
    const f = d.funnel;
    return {
      title: 'Reminder funnel',
      head: ['Stage', 'Reminders', 'Share of sent'],
      rows: [
        ['Sent', f.sent, share(f.sent, f.sent)],
        ['Delivered', f.delivered, share(f.delivered, f.sent)],
        ['Read', f.read, share(f.read, f.sent)],
        ['Confirmed', f.confirmed, share(f.confirmed, f.sent)],
        ['Asked to reschedule', f.reschedule, share(f.reschedule, f.sent)],
        ['Not delivered', f.failed, share(f.failed, f.sent)],
      ],
    };
  },
  visits: (d) => ({
    title: 'Visits per week',
    head: ['Week starting', 'Booked', 'Seen', 'Missed', 'Still to come'],
    rows: d.weekly.map((w) => [dayKey(w.start), w.booked, w.seen, w.missed, w.toCome]),
  }),
  mix: (d) => {
    const total = d.mix.reduce((s, m) => s + m.value, 0);
    return { title: 'Visit mix', head: ['Visit type', 'Visits seen', 'Share'], rows: d.mix.map((m) => [m.label, m.value, share(m.value, total)]) };
  },
  hours: (d) => ({
    title: 'Busiest hours (visits seen)',
    head: ['Weekday', ...d.hours.map(hourName)],
    rows: d.heat.map((row) => [DAY_NAME(row[0].dow), ...row.map((c) => (c.closed ? 'Closed' : c.v))]),
  }),
  booking: (d) => {
    const total = d.sources.reduce((s, x) => s + x.value, 0);
    return { title: 'How patients book', head: ['Channel', 'Booked visits', 'Share'], rows: d.sources.map((s) => [s.label, s.value, share(s.value, total)]) };
  },
  clinicians: (d) => ({
    title: 'Clinicians',
    head: ['Clinician', 'Role', 'Visits seen', 'Booked capacity', 'No-show rate', 'Average start delay (min)'],
    rows: sorted(d.clinicians).map((r) => [r.c.name, r.c.role, r.visits, pct(r.util), pct(r.noShow, 1), Math.round(r.delay)]),
  }),
  inbox: (d) => ({
    title: 'Inbox',
    head: ['Conversations', 'Count'],
    rows: [['Waiting on us', d.inbox.waiting], ['Waiting on the patient', d.inbox.withPatient], ['Resolved', d.inbox.resolved], ...d.inbox.labels.map((l) => [`Open, labelled ${l.label}`, l.value])],
  }),
};
const EXPORTS = {
  full: { label: 'Full report', text: 'Every table on this page, in one file', keys: ['weekly', 'funnel', 'mix', 'hours', 'booking', 'clinicians', 'inbox'] },
  weekly: { label: 'Weekly summary', text: 'Booked, seen and no-shows per week', keys: ['weekly'] },
  clinicians: { label: 'Clinicians', text: 'Visits, capacity and no-shows per clinician', keys: ['clinicians'] },
  hours: { label: 'Busiest hours', text: 'Visits seen by weekday and hour', keys: ['hours'] },
};

function sorted(list) {
  const val = (r) => (sort.key === 'name' ? r.c.name.replace(/^Dr\.?\s+/, '') : r[sort.key]);
  return [...list].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sort.dir;
  });
}

// ---- Charts drawn at the size of their box ---------------------------------------------

const pctAxis = (v) => `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
const CHARTS = {
  noshow: (d, w, h) =>
    lineChart({
      labels: d.weekly.map((x) => x.label),
      series: [
        { name: 'With a WhatsApp reminder', values: d.weekly.map((x) => x.rem.rate * 100), color: C.with, area: false, tip: (i) => [pct(d.weekly[i].rem.rate, 1), `with a reminder, ${d.weekly[i].rem.missed} of ${d.weekly[i].rem.att} missed`] },
        { name: 'Without a reminder', values: d.weekly.map((x) => x.non.rate * 100), color: C.without, area: false, tip: (i) => [pct(d.weekly[i].non.rate, 1), `without one, ${d.weekly[i].non.missed} of ${d.weekly[i].non.att} missed`] },
      ],
      width: w,
      height: h,
      yFmt: pctAxis,
      endLabels: true,
      labelEvery: labelStep(d.weekly.length, w, 70),
      tipTitle: (i) => d.weekly[i].title,
      title: 'Weekly no-show rate with and without a WhatsApp reminder',
    }),
  visits: (d, w, h) =>
    columns({
      labels: d.weekly.map((x) => x.label),
      series: [
        { name: 'Seen', values: d.weekly.map((x) => x.seen), color: C.seen },
        { name: 'Missed', values: d.weekly.map((x) => x.missed), color: C.missed },
        { name: 'Still to come', values: d.weekly.map((x) => x.toCome), color: C.toCome, hatch: C.toComeInk },
      ],
      width: w,
      height: h,
      labelEvery: labelStep(d.weekly.length, w, 70),
      strong: d.weekly.findIndex((x) => x.current),
      tipTitle: (i) => d.weekly[i].title,
      tipRows: (i) => {
        const x = d.weekly[i];
        return [
          [C.seen, num(x.seen), 'seen'],
          [C.missed, num(x.missed), 'missed'],
          ...(x.toCome ? [[C.toComeInk, num(x.toCome), 'still to come']] : []),
          ['', num(x.booked), 'booked in all'],
        ];
      },
      title: 'Visits per week: seen, missed and still to come',
    }),
};

/** Draw every chart box in scope at its current width. Skips boxes whose size has not changed. */
function drawCharts(scope, data, force = false) {
  scope.querySelectorAll('[data-chart]').forEach((box) => {
    const w = Math.max(240, Math.round(box.clientWidth));
    const min = parseInt(getComputedStyle(box).getPropertyValue('--h'), 10) || 230;
    const h = Math.max(min, Math.round(box.clientHeight));
    const size = `${w}x${h}`;
    if (!force && box.dataset.size === size) return;
    box.dataset.size = size;
    setHTML(box, CHARTS[box.dataset.chart](data, w, h));
  });
}

// ---- Card parts ------------------------------------------------------------------------

const key = (color, kind = 'line') => html`<i class="key key--${kind}" style="--k:${color}"></i>`;
const legend = (items) => html`<div class="rlegend">${items.map(([color, label, kind = 'box']) => html`<span class="rlegend__item">${key(color, kind)}${label}</span>`)}</div>`;

function card({ id, span = false, ico, tone = '', title, sub = '', body, details = true, flush = false }) {
  return html`<section class="card rcard ${span ? 'span-2' : ''} ${flush ? 'card--flush' : ''}" data-card="${id}">
    <header class="rcard__head">
      <span class="card__icon ${tone ? `is-${tone}` : ''}">${icon(ico, 16)}</span>
      <div class="grow"><h2 class="card__title">${title}</h2>${sub ? html`<p class="card__sub">${sub}</p>` : ''}</div>
      ${details ? html`<button type="button" class="btn btn--ghost btn--sm rcard__more" data-action="rep-details" data-id="${id}" aria-label="${title}: open the details">Details ${icon('arrowUR', 14)}</button>` : ''}
    </header>
    <div class="rcard__body">${body}</div>
  </section>`;
}

const BODIES = {
  noshow(d) {
    const r = d.withRem;
    const n = d.withoutRem;
    const fewer = n.rate && r.att ? 1 - r.rate / n.rate : null;
    return html`<div class="rfigs">
        <div class="rfig"><span class="rfig__label">${key(C.with)}With a WhatsApp reminder</span><b class="rfig__value">${pct(r.rate, 1)}</b><span class="rfig__sub">${num(r.missed)} of ${num(r.att)} visits missed</span></div>
        <div class="rfig"><span class="rfig__label">${key(C.without)}Without a reminder</span><b class="rfig__value">${pct(n.rate, 1)}</b><span class="rfig__sub">${num(n.missed)} of ${num(n.att)} visits missed</span></div>
        ${fewer != null && fewer > 0
          ? html`<div class="rfig rfig--verdict"><span class="rfig__ico">${icon('wa', 16)}</span><div><b class="rfig__value">${pct(fewer)} fewer</b><span class="rfig__sub">no-shows when a reminder went out</span></div></div>`
          : ''}
      </div>
      <div class="rchart" data-chart="noshow" style="--h:236px"></div>
      <p class="rnote">${icon('clock', 14)}<span>${reminderNote()}</span></p>`;
  },
  funnel(d) {
    const f = d.funnel;
    const stages = [
      ['Sent', 'send', f.sent],
      ['Delivered', 'checks', f.delivered],
      ['Read', 'eye', f.read],
      ['Confirmed', 'calendar', f.confirmed],
    ];
    return html`<p class="rlead"><b>${num(f.sent)}</b><span>reminders for visits in this period</span></p>
      <ol class="rfunnel">
        ${stages.map(([label, ico, v], i) => {
          const color = i === 3 ? 'var(--wa)' : 'var(--primary)';
          return html`<li class="rfunnel__row ${i === 3 ? 'is-goal' : ''}" data-tip="${tip(label, [[color, num(v), 'reminders'], ['', share(v, f.sent), 'of those sent']], 'box')}">
            <span class="rfunnel__ico">${icon(ico, 15)}</span>
            <span class="rfunnel__label">${label}</span>
            <b class="rfunnel__n tnum">${num(v)}</b>
            <span class="rfunnel__pct tnum">${pct(f.sent ? v / f.sent : 0)}</span>
            <span class="rtrack"><i data-fill style="width:${f.sent ? ((v / f.sent) * 100).toFixed(1) : 0}%;--c:${color}"></i></span>
          </li>`;
        })}
      </ol>
      <div class="rfoot">
        <span>${icon('refresh', 14)}<b class="tnum">${num(f.reschedule)}</b> asked to reschedule</span>
        <span>${icon('alert', 14)}<b class="tnum">${num(f.failed)}</b> not delivered</span>
      </div>`;
  },
  visits(d) {
    const booked = d.weekly.reduce((s, w) => s + w.booked, 0);
    const toCome = d.weekly.reduce((s, w) => s + w.toCome, 0);
    const cur = d.weekly.find((w) => w.current);
    return html`<div class="rlead-row">
        <p class="rlead"><b>${num(d.seen)}</b><span>visits seen of ${num(booked)} booked${cur ? html`, <span class="rlead__now">${num(cur.seen)} so far this week</span>` : ''}</span></p>
        ${legend([[C.seen, 'Seen'], [C.missed, 'Missed'], ...(toCome ? [['', 'Still to come', 'hatch']] : [])])}
      </div>
      <div class="rchart" data-chart="visits" style="--h:236px"></div>`;
  },
  mix(d) {
    const total = d.mix.reduce((s, m) => s + m.value, 0);
    const top = Math.max(1, ...d.mix.map((m) => m.value));
    return html`<p class="rlead"><b>${num(total)}</b><span>visits seen, by type</span></p>
      <ul class="rrank">
        ${d.mix.map(
          (m) => html`<li class="rrank__row ${m.other ? 'is-other' : ''}" data-tip="${tip(m.label, [[m.other ? 'var(--faint)' : 'var(--primary)', num(m.value), 'visits seen'], ['', share(m.value, total), 'of all visits']], 'box')}">
            <span class="rrank__label">${m.label}</span>
            <b class="tnum">${num(m.value)}</b>
            <span class="rrank__pct tnum">${pct(total ? m.value / total : 0)}</span>
            <span class="rtrack"><i data-fill style="width:${((m.value / top) * 100).toFixed(1)}%;--c:${m.other ? 'var(--faint)' : 'var(--primary)'}"></i></span>
          </li>`,
        )}
      </ul>`;
  },
  hours(d) {
    const cells = d.heat.map((row) =>
      row.map((c) => {
        const title = `${DAY_NAME(c.dow)}, ${hourName(c.h)} – ${hourName(c.h + 1)}`;
        if (c.closed) return { closed: true, tip: tip(title, [['', 'Closed', '']]) };
        const marks = [c === d.busiest && 'top', c.now && 'now'].filter(Boolean);
        return {
          v: c.v,
          marks,
          tip: tip(
            title,
            [
              ['var(--primary)', num(c.v), 'visits seen'],
              ['', c.perWeek.toFixed(1), 'a week on average'],
              ...(c.open < 60 ? [['', `${c.open} min`, 'of this hour open']] : []),
              ...(c.now ? [['var(--now)', 'Now', '']] : []),
            ],
            'box',
          ),
        };
      }),
    );
    const b = d.busiest;
    const q = d.quietest;
    return html`${heatmap({ rows: d.heat.map((r) => DAY_SHORT(r[0].dow)), cols: d.hours.map(hourShort), cells, label: 'Visits seen by weekday and hour' })}
      <div class="heat-foot">
        <div class="heat-facts">
          ${b ? html`<span><i class="heat-dot"></i>Busiest: <b>${DAY_NAME(b.dow)} ${hourName(b.h)}</b>, about ${num(b.perWeek)} visits a week</span>` : ''}
          ${q ? html`<span>Quietest full hour: <b>${DAY_NAME(q.dow)} ${hourName(q.h)}</b>, about ${num(q.perWeek)} a week</span>` : ''}
        </div>
        <div class="heat-legend" aria-hidden="true">Fewer ${HEAT_STEPS.map((a) => html`<i style="--a:${a}"></i>`)} More<span class="heat-legend__sep"></span><i class="is-closed"></i>Closed<i class="is-now"></i>Now</div>
      </div>`;
  },
  booking(d) {
    const total = d.sources.reduce((s, x) => s + x.value, 0);
    const wa = d.sources.find((s) => s.key === 'whatsapp');
    return html`<p class="rlead"><b>${pct(total && wa ? wa.value / total : 0)}</b><span>of ${num(total)} visits were booked on WhatsApp</span></p>
      <ul class="rchan">
        ${d.sources.map((s) => {
          const color = s.key === 'whatsapp' ? 'var(--wa)' : 'var(--primary)';
          return html`<li class="rchan__row ${s.key === 'whatsapp' ? 'is-wa' : ''}" data-tip="${tip(s.label, [[color, num(s.value), 'booked visits'], ['', share(s.value, total), 'of all bookings']], 'box')}">
            <span class="rchan__ico">${icon(CHANNEL_ICON[s.key] || 'link', 16)}</span>
            <span class="rchan__label">${s.label}</span>
            <b class="tnum">${num(s.value)}</b>
            <span class="rchan__pct tnum">${pct(total ? s.value / total : 0)}</span>
            <span class="rtrack"><i data-fill style="width:${total ? ((s.value / total) * 100).toFixed(1) : 0}%;--c:${color}"></i></span>
          </li>`;
        })}
      </ul>`;
  },
  clinicians(d) {
    const cols = [
      ['name', 'Clinician', ''],
      ['visits', 'Visits', 'num'],
      ['util', 'Booked capacity', ''],
      ['noShow', 'No-show', 'num'],
      ['delay', 'Avg start delay', 'num'],
    ];
    const th = ([k, label, cls]) => {
      const on = sort.key === k;
      return html`<th class="${cls}" aria-sort="${on ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}"><button type="button" class="th-sort ${on ? 'is-on' : ''} ${on && sort.dir > 0 ? 'is-asc' : ''}" data-action="rep-sort" data-k="${k}">${label}<span class="th-sort__ico">${icon('chevD', 13)}</span></button></th>`;
    };
    return html`<div class="table-wrap"><table class="table rtable">
        <thead><tr>${cols.map(th)}</tr></thead>
        <tbody>${sorted(d.clinicians).map(
          (r) => html`<tr class="rtable__row" data-action="rep-clin" data-id="${r.c.id}">
            <td><button type="button" class="rtable__who" data-action="rep-clin" data-id="${r.c.id}" aria-label="Open ${r.c.name}'s week in the schedule">${avatar(r.c.name, 'sm', r.c.id)}<span class="col"><span class="strong">${r.c.name}</span><span class="muted small">${r.c.role}</span></span></button></td>
            <td class="num">${num(r.visits)}</td>
            <td class="rtable__cap" data-tip="${tip(r.c.name, [[`var(--clin-${r.c.color})`, pct(r.util), 'of working hours booked']], 'box')}"><span class="rtrack"><i data-fill style="width:${(Math.min(1, r.util) * 100).toFixed(0)}%;--c:var(--clin-${r.c.color})"></i></span><span class="tnum small strong">${pct(r.util)}</span></td>
            <td class="num">${pct(r.noShow, 1)}</td>
            <td class="num">${Math.round(r.delay)} min</td>
          </tr>`,
        )}</tbody>
      </table></div>
      <p class="table-foot">${icon('calendar', 14)} Select a clinician to open their week in the schedule. Booked capacity is booked time against working hours.</p>`;
  },
  inbox(d) {
    const i = d.inbox;
    const parts = [
      { label: 'Waiting on us', value: i.waiting, color: 'var(--now)' },
      { label: 'Waiting on the patient', value: i.withPatient, color: 'var(--primary)' },
      { label: 'Resolved', value: i.resolved, color: 'var(--faint)' },
    ];
    const all = parts.reduce((s, p) => s + p.value, 0);
    const top = Math.max(1, ...i.labels.map((l) => l.value));
    return html`<p class="rlead"><b>${num(i.waiting)}</b><span>${i.waiting === 1 ? 'conversation is' : 'conversations are'} waiting on us${i.oldest ? html`, the longest for <b class="rlead__now">${dur(i.oldest)}</b>` : ''}</span></p>
      ${segBar(
        parts.map((p) => ({ ...p, tip: tip(p.label, [[p.color, num(p.value), 'conversations'], ['', share(p.value, all), 'of all']], 'box') })),
        'Conversations by status',
      )}
      <div class="rlegend rlegend--counts">${parts.map((p) => html`<span class="rlegend__item">${key(p.color, 'box')}${p.label}<b class="tnum">${num(p.value)}</b></span>`)}</div>
      <h3 class="rsub">Open conversations by label</h3>
      ${i.labels.length
        ? html`<div class="lbl-bars">${i.labels.map(
            (l) => html`<button type="button" class="lbl-bar" data-action="rep-label" data-q="${l.label}" aria-label="Show the ${l.value} open conversations labelled ${l.label} in the inbox"><span>${pill(l.label, l.tone, { sm: true })}</span><span class="lbl-bar__track"><i class="tone-${l.tone}" data-fill style="width:${((l.value / top) * 100).toFixed(0)}%"></i></span><b class="tnum">${l.value}</b></button>`,
          )}</div>`
        : html`<p class="muted small">No open conversation has a label.</p>`}
      <p class="rnote">${icon('reply', 14)}<span>Median first reply <b>${Math.round(i.median)} min</b>. Auto-replies are not counted.</span></p>`;
  },
};

const CARDS = [
  { id: 'noshow', span: true, ico: 'flag', tone: 'red', title: 'No-show rate', sub: 'Share of visits the patient missed, by week' },
  { id: 'funnel', ico: 'send', tone: 'green', title: 'Reminder funnel', sub: 'What happened to each WhatsApp reminder' },
  { id: 'visits', span: true, ico: 'chart', title: 'Visits per week', sub: 'Every booked visit: seen, missed or still to come' },
  { id: 'mix', ico: 'stethoscope', tone: 'violet', title: 'Visit mix', sub: 'Visits seen, by visit type' },
  { id: 'hours', span: true, ico: 'clock', tone: 'amber', title: 'Busiest hours', sub: 'Visits seen by weekday and starting hour' },
  { id: 'booking', ico: 'link', tone: 'sky', title: 'How patients book', sub: 'Booked visits by channel' },
  { id: 'clinicians', span: true, ico: 'users', title: 'Clinicians', sub: 'Sorted by the column you choose', details: false, flush: true },
  { id: 'inbox', ico: 'inbox', tone: 'green', title: 'Inbox health', sub: 'WhatsApp conversations right now', details: false },
];

// ---- Page ------------------------------------------------------------------------------

export default {
  mount(root) {
    root.innerHTML = String(html`<section class="stats" data-anim data-region="stats"></section><div class="report-grid" data-anim data-region="grid"></div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);
    let animate = true;
    let data = null;
    // Live: the bootstrap holds only part of the visits; the period and the one before it are fetched first. After a failure
    // there is no new try until the period is picked again or Try again is pressed, so it can't loop or repeat the toast.
    // A failed period shows a failure block, never numbers counted from the part of the visits the browser holds.
    let asked = 0;
    let failed = false;
    const span = () => ({ from: period(now()).prevStart, to: now() });
    function loadPeriod() {
      const w = weeks;
      if (!LIVE) return;
      if (appointmentsLoaded(span())) {
        asked = 0;
        failed = false;
        return;
      }
      if (failed || asked === w) return;
      asked = w;
      loadAppointments(span()).then(
        () => asked === w && (asked = 0),
        () => {
          if (asked !== w) return;
          failed = true;
          toast("Couldn't load older visits. Try again.", { tone: 'warn' });
          render();
        },
      );
    }
    const range = () => `${date(data.start)} – ${dateY(data.t)}`;

    const periods = () => html`<div class="seg" role="group" aria-label="Period">${[4, 12].map(
        (w) => html`<button type="button" class="seg__btn ${weeks === w ? 'is-active' : ''}" data-action="rep-weeks" data-w="${w}" aria-pressed="${String(weeks === w)}">${w} weeks</button>`,
      )}</div>`;

    function header() {
      setHeader({
        title: 'Reports',
        sub: `${range()} · last ${weeks} weeks, this one so far`,
        actions: html`${periods()}
          <button type="button" class="btn" data-action="rep-export" aria-haspopup="menu">${icon('download', 16)} Export ${icon('chevD', 14)}</button>`,
      });
    }

    function stats() {
      const d = data;
      const vs = `vs the same ${weeks} weeks before`;
      const visitDelta = d.prevSeen ? (d.seen - d.prevSeen) / d.prevSeen : 0;
      const rateDelta = (d.rate.rate - d.prevRate.rate) * 100;
      const f = d.funnel;
      setHTML(R('stats'), [
        stat({
          label: 'Visits seen',
          ico: 'check',
          tone: 'indigo',
          value: num(d.seen),
          count: d.seen,
          note: d.hasPrev
            ? html`<span class="delta ${visitDelta >= 0 ? 'delta--good' : 'delta--bad'}">${visitDelta >= 0 ? '▲' : '▼'} ${pct(Math.abs(visitDelta), 1)}</span> ${vs}`
            : `About ${num(d.seen / Math.max(1, d.weeksSoFar))} a week`,
        }),
        stat({
          label: 'No-show rate',
          ico: 'flag',
          tone: 'red',
          value: pct(d.rate.rate, 1),
          count: (d.rate.rate * 100).toFixed(1),
          dec: 1,
          suffix: '%',
          note: d.hasPrev
            ? html`<span class="delta ${rateDelta <= 0 ? 'delta--good' : 'delta--bad'}">${rateDelta <= 0 ? '▼' : '▲'} ${Math.abs(rateDelta).toFixed(1)} pts</span> ${vs}`
            : `${num(d.rate.missed)} of ${num(d.rate.att)} visits missed`,
        }),
        stat({ label: 'Median first reply', ico: 'reply', tone: 'green', value: html`${Math.round(d.inbox.median)}<small> min</small>`, note: 'Team replies on WhatsApp' }),
        stat({
          label: 'Reminders confirmed',
          ico: 'send',
          tone: 'violet',
          value: pct(f.sent ? f.confirmed / f.sent : 0),
          count: f.sent ? Math.round((f.confirmed / f.sent) * 100) : 0,
          suffix: '%',
          note: `${num(f.confirmed)} of ${num(f.sent)} reminders`,
          meter: f.sent ? f.confirmed / f.sent : 0,
        }),
      ]);
    }

    function grid() {
      setHTML(
        R('grid'),
        CARDS.map((c) => card({ ...c, body: BODIES[c.id](data) })),
      );
      drawCharts(R('grid'), data, true);
      watch();
      if (animate) growCharts(R('grid'));
      animate = false;
    }

    function render() {
      loadPeriod();
      if (LIVE && !appointmentsLoaded(span())) {
        if (failed) {
          data = null; // so Try again waits like a first paint
          animate = true;
          setHeader({ title: 'Reports', actions: periods() });
          setHTML(R('stats'), '');
          setHTML(R('grid'), html`<div style="grid-column:1/-1">${empty("Couldn't load older visits.", '', 'alert', html`<button type="button" class="btn btn--sm" data-action="rep-retry">Try again</button>`)}</div>`);
          return;
        }
        // The first paint waits for the numbers; a changed period keeps the old screen until they arrive.
        if (!data) {
          setHeader({ title: 'Reports' });
          setHTML(R('grid'), html`<div style="grid-column:1/-1">${empty('Loading visits…', '', 'chart')}</div>`);
        }
        return;
      }
      data = compute();
      header();
      stats();
      grid();
    }

    // Charts follow their box: a narrower window gets a narrower chart with the same text size.
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => data && drawCharts(R('grid'), data));
    });
    // Watch the grid and each chart box: a box also changes height when a neighbouring card does.
    function watch() {
      ro.disconnect();
      ro.observe(R('grid'));
      R('grid').querySelectorAll('[data-chart]').forEach((box) => ro.observe(box));
    }

    function exportCSV(which) {
      const ex = EXPORTS[which];
      const blocks = ex.keys.map((k) => TABLES[k](data));
      const rows = blocks.length === 1 ? [blocks[0].head, ...blocks[0].rows] : blocks.flatMap((b, i) => [...(i ? [[]] : []), [b.title], b.head, ...b.rows]);
      const name = `${ex.label.toLowerCase().replace(/\s+/g, '-')}-${dayKey(data.start)}-to-${dayKey(data.t)}.csv`;
      download(name, toCSV(rows), 'text/csv;charset=utf-8');
      toast(`${ex.label} downloaded`);
    }

    function details(id) {
      const def = CARDS.find((c) => c.id === id);
      const table = TABLES[id](data);
      const chart = CHARTS[id] ? html`<div class="rchart rdetail__chart" data-chart="${id}" style="--h:300px"></div>` : '';
      const view = chart || html`<div class="rdetail__view">${BODIES[id](data)}</div>`;
      const file = `${table.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}-${dayKey(data.start)}-to-${dayKey(data.t)}.csv`;
      openModal({
        title: def.title,
        sub: `${range()} · ${def.sub}`,
        size: 'lg',
        body: html`<div class="rdetail">${view}${id === 'visits' ? legend([[C.seen, 'Seen'], [C.missed, 'Missed'], ['', 'Still to come', 'hatch']]) : ''}${
          id === 'noshow' ? legend([[C.with, 'With a WhatsApp reminder', 'line'], [C.without, 'Without a reminder', 'line']]) : ''
        }
          <div class="table-wrap rdetail__table"><table class="table">
            <thead><tr>${table.head.map((h, i) => html`<th class="${i ? 'num' : ''}">${h}</th>`)}</tr></thead>
            <tbody>${table.rows.map((r) => html`<tr>${r.map((v, i) => (i ? html`<td class="num">${typeof v === 'number' ? num(v) : v}</td>` : html`<td>${v}</td>`))}</tr>`)}</tbody>
          </table></div></div>`,
        foot: html`<button type="button" class="btn" data-close>Close</button><button type="button" class="btn btn--primary" data-action="rep-detail-csv">${icon('download', 16)} Download CSV</button>`,
        handlers: {
          click: {
            'rep-detail-csv': () => {
              download(file, toCSV([table.head, ...table.rows]), 'text/csv;charset=utf-8');
              toast(`${table.title} downloaded`);
            },
          },
        },
        onOpen: (panel) => {
          drawCharts(panel, data, true);
          growCharts(panel);
        },
      });
    }

    const off = onAll({
      click: {
        'rep-weeks': (el) => {
          const w = Number(el.dataset.w);
          if (w === weeks) return;
          weeks = w;
          failed = false;
          asked = 0;
          animate = true;
          render();
        },
        'rep-retry': () => {
          failed = false;
          asked = 0;
          render();
        },
        'rep-export': (el) =>
          openPopover(
            el,
            html`<div class="menu rexport" role="menu">${Object.entries(EXPORTS).map(
              ([k, ex]) => html`<button type="button" class="menu__item" role="menuitem" data-action="rep-csv" data-k="${k}">${icon(k === 'full' ? 'download' : k === 'clinicians' ? 'users' : k === 'hours' ? 'clock' : 'chart', 16)}<span class="rexport__text"><b>${ex.label}</b><small>${ex.text}</small></span></button>`,
            )}</div>`,
            { align: 'end' },
          ),
        'rep-csv': (el) => exportCSV(el.dataset.k),
        'rep-details': (el) => details(el.dataset.id),
        'rep-sort': (el) => {
          const k = el.dataset.k;
          sort = sort.key === k ? { key: k, dir: -sort.dir } : { key: k, dir: k === 'name' ? 1 : -1 };
          const box = R('grid').querySelector('[data-card="clinicians"] .rcard__body');
          setHTML(box, BODIES.clinicians(data));
          box.querySelector(`[data-action="rep-sort"][data-k="${k}"]`)?.focus();
        },
        'rep-clin': (el) => weekFor(el.dataset.id),
        'rep-label': (el) => inboxSearch(el.dataset.q),
      },
    });

    render();
    return {
      refresh: render,
      unmount() {
        asked = 0; // a load still on its way says nothing once the page is gone
        off();
        ro.disconnect();
        cancelAnimationFrame(raf);
      },
    };
  },
};
