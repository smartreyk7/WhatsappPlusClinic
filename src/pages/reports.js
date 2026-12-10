import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { now } from '../core/clock.js';
import { date, dateY, dayKey, startOfDay, addDays, pct, num, plural } from '../core/format.js';
import { capacityMins, medianReplyMins, waitingOnUs } from '../core/select.js';
import { avatar, stat } from '../core/ui.js';
import { SOURCES, LABELS } from '../data/defs.js';
import { growCharts } from '../core/anim.js';
import { download, toCSV } from '../core/download.js';
import { lineChart, barChart, donut, heatmap, hbars } from '../ui/charts.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';

let weeks = 12;
const MIX_COLORS = ['var(--clin-1)', 'var(--clin-4)', 'var(--clin-5)', 'var(--clin-2)', 'var(--clin-3)', 'var(--violet)', 'var(--faint)'];
const TONE_VAR = { indigo: 'var(--primary)', red: 'var(--red)', teal: 'var(--teal)', violet: 'var(--violet)', rose: 'var(--rose)', amber: 'var(--amber)', sky: 'var(--sky)' };

function compute() {
  const t = now();
  const end = startOfDay(t);
  const start = addDays(end, -weeks * 7);
  const prevStart = addDays(start, -weeks * 7);
  const all = db().appointments;
  const range = all.filter((a) => a.start >= start && a.start < end);
  const prev = all.filter((a) => a.start >= prevStart && a.start < start);
  const attended = (l) => l.filter((a) => a.status === 'done' || a.status === 'no_show');
  const nsRate = (l) => {
    const x = attended(l);
    return x.length ? x.filter((a) => a.status === 'no_show').length / x.length : 0;
  };
  const done = range.filter((a) => a.status === 'done');

  const weekly = Array.from({ length: weeks }, (_, w) => {
    const ws = addDays(start, w * 7);
    const we = addDays(ws, 7);
    const b = range.filter((a) => a.start >= ws && a.start < we);
    return { start: ws, label: date(ws), visits: b.filter((a) => a.status === 'done').length, noShow: nsRate(b), booked: b.filter((a) => a.status !== 'cancelled').length };
  });

  const reminded = range.filter((a) => a.reminder);
  const state = (list) => reminded.filter((a) => list.includes(a.reminder.state)).length;
  const funnel = {
    sent: reminded.length,
    delivered: state(['delivered', 'read', 'confirmed', 'reschedule']),
    read: state(['read', 'confirmed', 'reschedule']),
    confirmed: state(['confirmed']),
    reschedule: state(['reschedule']),
    failed: state(['failed']),
  };
  const withRem = attended(range).filter((a) => a.reminder && a.reminder.state !== 'failed');
  const without = attended(range).filter((a) => !a.reminder || a.reminder.state === 'failed');

  const mixCount = {};
  done.forEach((a) => (mixCount[a.type] = (mixCount[a.type] || 0) + 1));
  const sorted = Object.entries(mixCount).sort((a, b) => b[1] - a[1]);
  const mix = sorted.slice(0, 6).map(([label, value], i) => ({ label, value, color: MIX_COLORS[i] }));
  const rest = sorted.slice(6).reduce((s, [, v]) => s + v, 0);
  if (rest) mix.push({ label: 'Other', value: rest, color: MIX_COLORS[6] });

  const hours = [8, 9, 10, 11, 12, 13, 14, 15, 16];
  const heat = [1, 2, 3, 4, 5, 6].map((dow) => hours.map((h) => done.filter((a) => new Date(a.start).getDay() === dow && new Date(a.start).getHours() === h).length));

  const booked = range.filter((a) => a.status !== 'cancelled');
  const sources = Object.entries(SOURCES).map(([k, s]) => ({ label: s.label, value: booked.filter((a) => a.source === k).length, color: s.color }));

  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const clinicians = db().clinicians.map((c) => {
    const mine = range.filter((a) => a.clinicianId === c.id);
    const seen = mine.filter((a) => a.status === 'done');
    const cap = days.reduce((s, d) => s + capacityMins(d, c.id), 0);
    const mins = mine.filter((a) => a.status !== 'cancelled').reduce((s, a) => s + a.dur, 0);
    const delays = seen.filter((a) => a.delay != null);
    return { c, visits: seen.length, util: cap ? mins / cap : 0, noShow: nsRate(mine), delay: delays.length ? delays.reduce((s, a) => s + a.delay, 0) / delays.length : 0 };
  });

  const convs = db().conversations;
  const labelCounts = Object.entries(LABELS)
    .map(([k, d]) => ({ label: d.label, value: convs.filter((c) => c.labels.includes(k)).length, color: TONE_VAR[d.tone] }))
    .filter((x) => x.value)
    .sort((a, b) => b.value - a.value);

  return {
    t,
    start,
    end,
    weekly,
    done,
    prevDone: prev.filter((a) => a.status === 'done').length,
    rate: nsRate(range),
    prevRate: nsRate(prev),
    funnel,
    remRate: nsRate(withRem),
    noRemRate: nsRate(without),
    mix,
    hours,
    heat,
    sources,
    clinicians,
    labelCounts,
    inbox: { median: medianReplyMins(), open: convs.filter((c) => c.status === 'open').length, resolved: convs.filter((c) => c.status === 'resolved').length, waiting: convs.filter(waitingOnUs).length },
  };
}

export default {
  mount(root) {
    root.innerHTML = String(html`<section class="stats" data-anim data-region="stats"></section><div class="report-grid" data-anim data-region="grid"></div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);
    let animate = true;
    let data = null;

    function header() {
      setHeader({
        title: 'Reports',
        sub: `${dateY(data.start)} – ${dateY(addDays(data.end, -1))} · last ${weeks} weeks`,
        actions: html`<div class="seg">${[4, 12].map((w) => html`<button type="button" class="seg__btn ${weeks === w ? 'is-active' : ''}" data-action="rep-weeks" data-w="${w}">${w} weeks</button>`)}</div>
          <button type="button" class="btn" data-action="rep-export">${icon('download', 16)} Export CSV</button>`,
      });
    }

    function stats() {
      const d = data;
      const hasPrev = d.prevDone > 0;
      const visitDelta = hasPrev ? (d.done.length - d.prevDone) / d.prevDone : 0;
      const rateDelta = (d.rate - d.prevRate) * 100;
      const noPrev = `No data before ${dateY(d.start)} to compare`;
      setHTML(R('stats'), [
        stat({
          label: 'Visits completed',
          ico: 'check',
          tone: 'indigo',
          value: num(d.done.length),
          count: d.done.length,
          note: hasPrev ? html`<span class="delta ${visitDelta >= 0 ? 'delta--good' : 'delta--bad'}">${visitDelta >= 0 ? '▲' : '▼'} ${pct(Math.abs(visitDelta), 1)}</span> vs previous ${weeks} weeks` : noPrev,
        }),
        stat({
          label: 'No-show rate',
          ico: 'flag',
          tone: 'red',
          value: pct(d.rate, 1),
          count: (d.rate * 100).toFixed(1),
          dec: 1,
          suffix: '%',
          note: hasPrev ? html`<span class="delta ${rateDelta <= 0 ? 'delta--good' : 'delta--bad'}">${rateDelta <= 0 ? '▼' : '▲'} ${Math.abs(rateDelta).toFixed(1)} pts</span> vs previous ${weeks} weeks` : noPrev,
        }),
        stat({ label: 'Median first reply', ico: 'reply', tone: 'green', value: html`${Math.round(d.inbox.median)}<small> min</small>`, note: 'WhatsApp inbox, team replies only' }),
        stat({
          label: 'Reminders confirmed',
          ico: 'send',
          tone: 'violet',
          value: pct(d.funnel.sent ? d.funnel.confirmed / d.funnel.sent : 0),
          count: d.funnel.sent ? Math.round((d.funnel.confirmed / d.funnel.sent) * 100) : 0,
          suffix: '%',
          note: `${num(d.funnel.confirmed)} of ${num(d.funnel.sent)} reminders`,
        }),
      ]);
    }

    function grid() {
      const d = data;
      const every = weeks > 6 ? 2 : 1;
      const card = (cls, ico, tone, title, sub, content) =>
        html`<section class="card ${cls}"><header class="card__head card__head--plain"><span class="card__icon ${tone ? `is-${tone}` : ''}">${icon(ico, 16)}</span><div class="grow"><h2 class="card__title">${title}</h2>${
          sub ? html`<p class="card__sub">${sub}</p>` : ''
        }</div></header><div class="card__body">${content}</div></section>`;
      const f = d.funnel;
      const mixTotal = d.mix.reduce((s, m) => s + m.value, 0);

      setHTML(R('grid'), [
        card(
          'span-2',
          'flag',
          'red',
          'No-show rate by week',
          'Share of booked visits where the patient did not come',
          html`<div class="figures">
            <div><div class="figure__value" style="color:var(--wa)">${pct(d.remRate, 1)}</div><div class="figure__label">with a WhatsApp reminder</div></div>
            <div><div class="figure__value" style="color:var(--red)">${pct(d.noRemRate, 1)}</div><div class="figure__label">without a reminder</div></div>
            <div><div class="figure__value">${d.noRemRate ? `${Math.max(0, Math.round((1 - d.remRate / d.noRemRate) * 100))}%` : '—'}</div><div class="figure__label">fewer no-shows when reminded</div></div>
          </div>
          ${lineChart({ labels: d.weekly.map((w) => w.label), series: [{ name: 'No-show rate', values: d.weekly.map((w) => w.noShow * 100), color: 'var(--red)' }], yFmt: (v) => `${Number.isInteger(v) ? v : v.toFixed(1)}%`, labelEvery: every, title: 'No-show rate by week' })}`,
        ),
        card(
          '',
          'send',
          'green',
          'Reminder funnel',
          `${num(f.sent)} WhatsApp reminders`,
          html`${hbars(
            [
              { label: 'Sent', value: f.sent, color: 'var(--faint)' },
              { label: 'Delivered', value: f.delivered, color: 'var(--sky)', sub: pct(f.sent ? f.delivered / f.sent : 0) },
              { label: 'Read', value: f.read, color: 'var(--violet)', sub: pct(f.sent ? f.read / f.sent : 0) },
              { label: 'Confirmed', value: f.confirmed, color: 'var(--wa)', sub: pct(f.sent ? f.confirmed / f.sent : 0) },
            ],
            { max: f.sent || 1 },
          )}<p class="muted small" style="margin-top:14px">${plural(f.reschedule, 'patient')} asked to reschedule · ${num(f.failed)} could not be delivered</p>`,
        ),
        card('span-2', 'chart', '', 'Visits per week', 'Completed visits', barChart({ labels: d.weekly.map((w) => w.label), values: d.weekly.map((w) => w.visits), highlight: d.weekly.length - 1, labelEvery: every, title: 'Visits per week' })),
        card(
          '',
          'stethoscope',
          'violet',
          'Visit mix',
          'By visit type',
          html`<div class="donut-wrap">${donut({ items: d.mix, center: num(mixTotal), sub: 'visits' })}<ul class="donut-legend">${d.mix.map(
            (m) => html`<li><i style="background:${m.color}"></i>${m.label}<b class="tnum">${pct(mixTotal ? m.value / mixTotal : 0)}</b></li>`,
          )}</ul></div>`,
        ),
        card(
          'span-2',
          'clock',
          'amber',
          'Busiest hours',
          'Completed visits by weekday and start time',
          heatmap({ rows: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], cols: d.hours.map((h) => (h === 12 ? '12p' : h > 12 ? `${h - 12}p` : `${h}a`)), values: d.heat, fmt: (v) => `${v} visits` }),
        ),
        card('', 'link', 'sky', 'How patients book', 'Share of booked visits', hbars(d.sources.map((s) => ({ ...s, sub: pct(s.value / Math.max(1, d.sources.reduce((a, b) => a + b.value, 0))) })))),
        html`<section class="card card--flush span-2"><header class="card__head"><span class="card__icon">${icon('users', 16)}</span><div class="grow"><h2 class="card__title">Clinicians</h2><p class="card__sub">Utilisation is booked time against working hours</p></div></header>
          <div class="table-wrap"><table class="table"><thead><tr><th>Clinician</th><th class="num">Visits</th><th>Booked capacity</th><th class="num">No-show</th><th class="num">Avg start delay</th></tr></thead><tbody>${d.clinicians.map(
            (r) => html`<tr>
              <td><div class="row">${avatar(r.c.name, 'sm', r.c.id)}<div class="col"><span class="strong">${r.c.name}</span><span class="muted small">${r.c.role}</span></div></div></td>
              <td class="num">${num(r.visits)}</td>
              <td style="min-width:160px"><div class="row"><div class="bar grow"><span style="width:${(Math.min(1, r.util) * 100).toFixed(0)}%;background:var(--clin-${r.c.color})"></span></div><span class="tnum small strong">${pct(r.util)}</span></div></td>
              <td class="num">${pct(r.noShow, 1)}</td>
              <td class="num">${Math.round(r.delay)} min</td>
            </tr>`,
          )}</tbody></table></div></section>`,
        card(
          '',
          'inbox',
          'green',
          'Inbox health',
          'WhatsApp conversations right now',
          html`<div class="figures">
            <div><div class="figure__value">${d.inbox.open}</div><div class="figure__label">open</div></div>
            <div><div class="figure__value">${d.inbox.waiting}</div><div class="figure__label">waiting on us</div></div>
            <div><div class="figure__value">${d.inbox.resolved}</div><div class="figure__label">resolved</div></div>
          </div>${d.labelCounts.length ? hbars(d.labelCounts) : html`<p class="muted small">No labels used yet.</p>`}`,
        ),
      ]);
      if (animate) growCharts(R('grid'));
      animate = false;
    }

    function render() {
      data = compute();
      header();
      stats();
      grid();
    }

    const off = onAll({
      click: {
        'rep-weeks': (el) => {
          weeks = Number(el.dataset.w);
          animate = true;
          render();
        },
        'rep-export': () => {
          const rows = [['Week starting', 'Visits completed', 'Booked visits', 'No-show rate'], ...data.weekly.map((w) => [dayKey(w.start), w.visits, w.booked, (w.noShow * 100).toFixed(1) + '%'])];
          download(`report-${weeks}-weeks-${dayKey(data.t)}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
          toast('Weekly report exported');
        },
      },
    });

    render();
    return { refresh: render, unmount: off };
  },
};
