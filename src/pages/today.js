import { html, setHTML, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, longDay, shortDay, chatTime, dur, pct, plural, daysBetween, startOfDay, addDays, date, rel, num, MIN, DAY } from '../core/format.js';
import {
  apptsOn,
  patient,
  clinician,
  fullName,
  unreadTotal,
  recallsDue,
  me,
  nextWorkingDay,
  capacityMins,
  nextFree,
  noShowStats,
  lastMessage,
  lastAt,
  waitingOnUs,
  isOpen,
  hoursFor,
  member,
} from '../core/select.js';
import { setApptStatus, pendingReminders, sendReminders, sendBlock } from '../core/ops.js';
import { pill, avatar, empty, stat, labelPills } from '../core/ui.js';
import { REMINDER_STATE, TYPE_COLOR, STATUS } from '../data/defs.js';
import { travel, rise, growCharts, reduced, popIn } from '../core/anim.js';
import { lineChart } from '../ui/charts.js';
import { gsap } from 'gsap';
import { setHeader } from '../ui/shell.js';
import { tiles } from '../ui/tiles.js';
import { toast } from '../ui/toast.js';
import { newAppointment, sendTemplateModal, apptDrawer } from '../ui/forms.js';
import { openModal } from '../ui/overlay.js';

let moved = null;
// Visits trend range in days, and the team activity filters. Kept across visits to the page.
let range = 14;
let actMine = false;
let actMore = false;

// The cards on Today and where they sit by default, in 12 columns and 12px row units.
// Cards that share a row share a height, so their edges line up.
const TILES = [
  { id: 'stat-visits', label: 'Visits today', x: 0, y: 0, w: 3, h: 15, minW: 2, minH: 11 },
  { id: 'stat-waiting', label: 'In the waiting room', x: 3, y: 0, w: 3, h: 15, minW: 2, minH: 11 },
  { id: 'stat-unread', label: 'Unread on WhatsApp', x: 6, y: 0, w: 3, h: 15, minW: 2, minH: 11 },
  { id: 'stat-noshow', label: 'No-shows', x: 9, y: 0, w: 3, h: 15, minW: 2, minH: 11 },
  { id: 'board', label: 'Front desk', x: 0, y: 15, w: 9, h: 56, minW: 5, minH: 28 },
  { id: 'queue', label: 'WhatsApp', x: 9, y: 15, w: 3, h: 56, minW: 3, minH: 20 },
  { id: 'timeline', label: 'Clinicians today', x: 0, y: 71, w: 12, h: 36, minW: 6, minH: 22 },
  { id: 'tomorrow', label: 'Reminders', x: 0, y: 107, w: 6, h: 30, minW: 3, minH: 22 },
  { id: 'trend', label: 'Visits', x: 6, y: 107, w: 6, h: 30, minW: 4, minH: 22 },
  { id: 'recalls', label: 'Recalls due', x: 0, y: 137, w: 3, h: 48, minW: 3, minH: 20 },
  { id: 'duty', label: 'Clinician load', x: 3, y: 137, w: 3, h: 48, minW: 3, minH: 20 },
  { id: 'activity', label: 'Team activity', x: 6, y: 137, w: 6, h: 48, minW: 3, minH: 20 },
];

const greeting = (t) => {
  const h = new Date(t).getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
// "tomorrow" or a short date, for the reminder button and card.
const dayWord = (day, t) => (daysBetween(t, day) === 1 ? 'tomorrow' : shortDay(day));

export default {
  mount(root) {
    const tile = (id, inner, cls = '') => html`<div class="tile${cls ? ` ${cls}` : ''}" data-tile="${id}" data-anim>${inner}</div>`;
    root.innerHTML = String(html`
      <div class="arrange" data-region="arrange" hidden></div>
      <div class="tiles" data-tiles>
        ${['stat-visits', 'stat-waiting', 'stat-unread', 'stat-noshow'].map((id) => tile(id, html`<div class="tile__stat" data-region="${id}"></div>`, 'tile--stat'))}
        ${tile(
          'board',
          html`<section class="card">
            <header class="card__head">
              <span class="card__icon">${icon('activity', 16)}</span>
              <div class="grow"><h2 class="card__title">Front desk</h2><p class="card__sub" data-region="flow-sub"></p></div>
              <a class="btn btn--sm btn--ghost" href="#/schedule" title="Full schedule"><span class="btn__label">Full schedule</span>${icon('chevR', 14)}</a>
            </header>
            <div class="board tile-fill" data-region="board"></div>
          </section>`,
        )}
        ${['queue', 'timeline', 'tomorrow', 'recalls', 'duty', 'trend', 'activity'].map((id) =>
          tile(id, html`<section class="card${id === 'timeline' ? ' ctl-card' : ''}" data-region="${id}"></section>`),
        )}
      </div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);

    const move = (id, status, verb) => {
      const a = db().appointments.find((x) => x.id === id);
      if (!a) return;
      // Remember where the ticket was, so it can travel to its new lane after the re-render.
      const el = root.querySelector(`[data-flow="${id}"]`);
      moved = { id, from: el?.getBoundingClientRect() || null };
      const undo = setApptStatus(id, status);
      toast(`${fullName(patient(a.patientId))} ${verb}`, { undo });
    };
    const off = on({
      'today-new': () => newAppointment(),
      'today-send': () => {
        const why = sendBlock('reminder');
        if (why) return toast(why, { tone: 'warn' });
        const n = sendReminders(nextWorkingDay(now()));
        if (n) toast(`Sending ${plural(n, 'reminder')} on WhatsApp. Replies will show up here.`);
      },
      'flow-checkin': (el) => move(el.dataset.id, 'arrived', 'checked in'),
      'flow-callin': (el) => move(el.dataset.id, 'in_consult', 'called in'),
      'flow-finish': (el) => move(el.dataset.id, 'done', 'marked as seen'),
      'flow-noshow': (el) => move(el.dataset.id, 'no_show', 'marked as a no-show'),
      'flow-open': (el) => apptDrawer(el.dataset.id),
      'recall-send': (el) => sendTemplateModal([el.dataset.id], 'annual_review_due'),
      'recall-book': (el) => newAppointment({ patientId: el.dataset.id, type: 'Annual check-up' }),
      'tl-slot': (el, e) => {
        const at = slotAt(el, e);
        if (at) newAppointment({ clinicianId: el.dataset.clin, start: at });
      },
      'trend-range': (el) => {
        range = Number(el.dataset.v);
        trend(true);
      },
      // Every chart has a table view (design rule): the same numbers, day by day.
      'trend-details': () => {
        if (!trendData) return;
        const { days, seen, miss, word } = trendData;
        openModal({
          title: 'Visits',
          sub: `Patients seen and no-shows per day, last ${word}`,
          body: html`<div class="table-wrap"><table class="table">
            <thead><tr><th>Day</th><th class="num">Seen</th><th class="num">No-shows</th></tr></thead>
            <tbody>${days.map((d, i) => html`<tr><td>${date(d)}</td><td class="num">${num(seen[i])}</td><td class="num">${num(miss[i])}</td></tr>`)}</tbody>
          </table></div>`,
        });
      },
      'act-mine': (el) => {
        actMine = el.dataset.v === 'mine';
        activity();
      },
      'act-more': () => {
        actMore = !actMore;
        activity();
      },
      'layout-edit': () => grid.start(),
      'layout-done': () => {
        grid.stop(true);
        toast(grid.isDefault() ? 'Using the default layout' : 'Layout saved in this browser');
      },
      'layout-cancel': () => grid.stop(false),
      'layout-reset': () => {
        grid.reset();
        arrangeBar();
      },
    });

    // Timeline: which bookable time (5-minute step) sits under the pointer on a clinician's track.
    function slotAt(track, e) {
      const h = hoursFor(now(), track.dataset.clin);
      if (!h) return null;
      const r = track.getBoundingClientRect();
      const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const step = 5 * MIN;
      const at = Math.floor((h.open + f * (h.close - h.open)) / step) * step;
      if (at < now() - step || at >= h.close) return null;
      if (h.lunch && at >= h.lunch[0] && at < h.lunch[1]) return null;
      return at;
    }
    // A hover marker showing the time a click would book.
    const ghostMove = (e) => {
      const track = e.target.closest?.('.ctl__track');
      root.querySelectorAll('.ctl__ghost.is-on').forEach((g) => g.closest('.ctl__track') !== track && g.classList.remove('is-on'));
      if (!track) return;
      const g = track.querySelector('.ctl__ghost');
      const at = !e.target.closest('.ctl__blk') && slotAt(track, e);
      if (!at) return g.classList.remove('is-on');
      const h = hoursFor(now(), track.dataset.clin);
      g.style.left = `${(((at - h.open) / (h.close - h.open)) * 100).toFixed(2)}%`;
      g.firstElementChild.textContent = time(at);
      g.classList.add('is-on');
    };
    const ghostOut = (e) => {
      if (!e.relatedTarget?.closest?.('.ctl__track')) root.querySelectorAll('.ctl__ghost.is-on').forEach((g) => g.classList.remove('is-on'));
    };
    root.addEventListener('pointermove', ghostMove);
    root.addEventListener('pointerout', ghostOut);

    function header() {
      const t = now();
      const day = nextWorkingDay(t);
      const pending = pendingReminders(day).length;
      setHeader({
        title: `${greeting(t)}, ${me().name.split(' ')[0]}`,
        sub: `${longDay(t)} · ${db().clinic.name}`,
        actions: html`${
          grid?.mode === 'grid' && !grid.editing
            ? html`<button type="button" class="btn btn--ghost" data-action="layout-edit" title="Move and resize the cards on this page">${icon('sliders', 16)} Customize</button>`
            : ''
        }<button type="button" class="btn" data-action="today-new">${icon('calendarPlus', 16)} New appointment</button>
          <button type="button" class="btn btn--wa" data-action="today-send" ${pending ? '' : 'disabled'}>${icon('send', 16)} ${
            pending ? `Remind ${dayWord(day, t)} · ${pending}` : `Reminders sent for ${dayWord(day, t)}`
          }</button>`,
      });
    }

    function stats() {
      const t = now();
      const list = apptsOn(t).filter((a) => a.status !== 'cancelled');
      const seen = list.filter((a) => a.status === 'done').length;
      const toCome = list.filter((a) => a.status === 'booked' || a.status === 'confirmed').length;
      const waiting = list.filter((a) => a.status === 'arrived');
      const avgWait = waiting.length ? waiting.reduce((s, a) => s + (t - a.arrivedAt), 0) / waiting.length : 0;
      const unread = unreadTotal();
      const oldest = db().conversations.filter((c) => c.status === 'open' && c.unread).reduce((m, c) => Math.min(m, c.lastInboundAt || t), t);
      const ns = noShowStats(t);
      const [sVisits, sWaiting, sUnread, sNoshow] = [
        stat({ label: 'Visits today', ico: 'calendar', tone: 'indigo', value: list.length, count: list.length, note: `${seen} seen · ${toCome} still to come`, meter: list.length ? seen / list.length : 0 }),
        stat({ label: 'In the waiting room', ico: 'clock', tone: 'amber', value: waiting.length, count: waiting.length, note: waiting.length ? `Average wait ${dur(avgWait)}` : 'Nobody waiting' }),
        stat({ label: 'Unread on WhatsApp', ico: 'wa', tone: 'green', value: unread, count: unread, note: unread ? `Oldest waiting ${dur(t - oldest)}` : 'Inbox zero' }),
        stat({
          label: 'No-shows · last 30 days',
          ico: 'flag',
          tone: 'red',
          value: pct(ns.rate, 1),
          count: (ns.rate * 100).toFixed(1),
          dec: 1,
          suffix: '%',
          note: html`<span class="delta delta--good">${pct(ns.reminded, 1)}</span> with reminders vs ${pct(ns.unreminded, 1)} without`,
        }),
      ];
      setHTML(R('stat-visits'), sVisits);
      setHTML(R('stat-waiting'), sWaiting);
      setHTML(R('stat-unread'), sUnread);
      setHTML(R('stat-noshow'), sNoshow);
    }

    function board() {
      const t = now();
      if (!isOpen(t)) {
        setHTML(R('flow-sub'), 'The clinic is closed today');
        setHTML(R('board'), html`<div style="grid-column:1/-1">${empty('Closed today', `Next opening: ${longDay(nextWorkingDay(t))}.`, 'calendar')}</div>`);
        return;
      }
      const list = apptsOn(t).filter((a) => a.status !== 'cancelled');
      const expected = list.filter((a) => a.status === 'booked' || a.status === 'confirmed');
      const waiting = list.filter((a) => a.status === 'arrived').sort((a, b) => a.arrivedAt - b.arrivedAt);
      const consult = list.filter((a) => a.status === 'in_consult');
      const done = list
        .filter((a) => a.status === 'done' || a.status === 'no_show')
        .sort((a, b) => (b.finishedAt || b.start) - (a.finishedAt || a.start));
      const working = db().clinicians.filter((c) => capacityMins(t, c.id));
      const roomsFree = working.filter((c) => !consult.some((a) => a.clinicianId === c.id)).length;
      setHTML(
        R('flow-sub'),
        html`${expected.length} expected · <span class="${waiting.length ? 'flow-sub__now' : ''}">${waiting.length} waiting</span> · ${consult.length} with a clinician · ${plural(roomsFree, 'room')} free`,
      );

      // A queue ticket: a stub with the time that matters for this lane, then who and with whom.
      const ticket = (a, { stub, stubNote = '', state = '', extra = '', mark = '', foot = '', meter = null }) => {
        const p = patient(a.patientId);
        const c = clinician(a.clinicianId);
        return html`<article class="ticket${state ? ` is-${state}` : ''}" data-flow="${a.id}">
          <button type="button" class="ticket__stub" data-action="flow-open" data-id="${a.id}" title="Open appointment, ${time(a.start)}">
            <b class="tnum">${stub}</b>${stubNote ? html`<span>${stubNote}</span>` : ''}
          </button>
          <div class="ticket__body">
            <span class="ticket__top"><a class="ticket__name ellipsis" href="#/patients/${p.id}" title="${fullName(p)}">${fullName(p)}</a>${mark}</span>
            <span class="ticket__meta"><i style="background:var(--clin-${c.color})"></i><span class="ellipsis">${c.short}${extra ? ` · ${extra}` : ''}</span></span>
            ${foot ? html`<div class="ticket__foot">${foot}</div>` : ''}
          </div>
          ${meter == null ? '' : html`<span class="ticket__meter" aria-hidden="true"><i style="width:${(Math.min(1, meter) * 100).toFixed(0)}%"></i></span>`}
        </article>`;
      };
      const clock = (t0) => time(t0).replace(/\s?[AP]M$/i, '');
      const ampm = (t0) => (time(t0).match(/[AP]M$/i) || [''])[0];
      const short = (ms) => {
        const m = Math.max(0, Math.round(ms / MIN));
        return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
      };
      const column = (title, lane, count, cards, more = '') =>
        html`<div class="lane lane--${lane}"><div class="lane__head"><span class="lane__dot"></span><span class="lane__title">${title}</span><span class="lane__count tnum">${count}</span></div><div class="lane__list">${
          cards.length ? cards : html`<div class="lane__empty">Nobody here</div>`
        }</div>${more}</div>`;

      const expectedCards = expected.slice(0, 6).map((a) => {
        const lateBy = t - a.start;
        const late = lateBy > 10 * MIN;
        return ticket(a, {
          stub: clock(a.start),
          stubNote: late ? `+${short(lateBy)}` : ampm(a.start),
          state: late ? 'late' : '',
          mark:
            a.status === 'confirmed'
              ? html`<span class="ticket__mark" title="Confirmed on WhatsApp" aria-label="Confirmed">${icon('check', 13)}</span>`
              : '',
          foot: html`<button type="button" class="btn btn--xs" data-action="flow-checkin" data-id="${a.id}">Check in</button>${
            late ? html`<button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="flow-noshow" data-id="${a.id}" title="Mark as no-show" aria-label="Mark ${fullName(patient(a.patientId))} as a no-show">${icon('x', 13)}</button>` : ''
          }`,
        });
      });
      const waitingCards = waiting.map((a) => {
        const w = t - a.arrivedAt;
        return ticket(a, {
          stub: short(w),
          stubNote: 'waiting',
          state: w > 15 * MIN ? 'overdue' : 'waiting',
          meter: w / (60 * MIN),
          extra: clock(a.start),
          foot: html`<button type="button" class="btn btn--xs btn--primary" data-action="flow-callin" data-id="${a.id}">${icon('door', 13)} Call in</button>`,
        });
      });
      const consultCards = consult.map((a) =>
        ticket(a, {
          stub: clock(a.calledAt || a.start),
          stubNote: 'in',
          state: 'consult',
          extra: clinician(a.clinicianId).room,
          foot: html`<button type="button" class="btn btn--xs" data-action="flow-finish" data-id="${a.id}">${icon('check', 13)} Finish</button>`,
        }),
      );
      const doneCards = done.slice(0, 4).map((a) =>
        a.status === 'no_show'
          ? ticket(a, { stub: clock(a.start), stubNote: 'no-show', state: 'noshow' })
          : ticket(a, { stub: clock(a.finishedAt || a.start), stubNote: 'out', state: 'done' }),
      );

      setHTML(R('board'), [
        column('Expected', 'expected', expected.length, expectedCards, expected.length > 6 ? html`<a class="lane__more" href="#/schedule">+${expected.length - 6} more today</a>` : ''),
        column('Waiting room', 'waiting', waiting.length, waitingCards),
        column('With a clinician', 'consult', consult.length, consultCards),
        column('Seen', 'done', done.length, doneCards, done.length > 4 ? html`<a class="lane__more" href="#/schedule">+${done.length - 4} more</a>` : ''),
      ]);
    }

    function tomorrow() {
      const t = now();
      const day = nextWorkingDay(t);
      const list = apptsOn(day).filter((a) => a.status !== 'cancelled');
      const onWa = list.filter((a) => patient(a.patientId)?.consent === 'opted_in');
      const offWa = list.filter((a) => patient(a.patientId)?.consent !== 'opted_in');
      const pending = pendingReminders(day);
      const st = { confirmed: 0, reschedule: 0, read: 0, delivered: 0, sent: 0, failed: 0 };
      onWa.forEach((a) => a.reminder && st[a.reminder.state]++);
      const confirmed = list.filter((a) => a.status === 'confirmed').length;
      const segs = [
        ['confirmed', 'var(--wa)'],
        ['reschedule', 'var(--violet)'],
        ['read', 'var(--sky)'],
        ['delivered', 'var(--faint)'],
        ['sent', 'var(--line)'],
        ['failed', 'var(--red)'],
      ];
      const label = dayWord(day, t);
      setHTML(
        R('tomorrow'),
        html`<header class="card__head">
          <span class="card__icon is-green">${icon('send', 16)}</span>
          <div class="grow"><h2 class="card__title">Reminders for ${label}</h2><p class="card__sub">${plural(list.length, 'appointment')} on ${shortDay(day)}</p></div>
          <a class="btn btn--sm btn--ghost" href="#/settings/reminders" title="Settings"><span class="btn__label">Settings</span>${icon('chevR', 14)}</a>
        </header>
        <div class="card__body remind tile-fill">
          <div class="remind__nums">
            <div><b class="tnum">${onWa.length}</b><span>on WhatsApp</span></div>
            <div><b class="tnum">${pending.length}</b><span>still to send</span></div>
            <div><b class="tnum">${confirmed}</b><span>confirmed</span></div>
            <div><b class="tnum">${st.reschedule}</b><span>want to reschedule</span></div>
          </div>
          <div class="segbar" role="img" aria-label="Reminder progress">
            ${segs.map(([k, c]) => (st[k] ? html`<span style="flex:${st[k]};background:${c}" title="${REMINDER_STATE[k].label}: ${st[k]}"></span>` : ''))}
            ${pending.length ? html`<span style="flex:${pending.length};background:var(--surface-3)" title="Not sent: ${pending.length}"></span>` : ''}
          </div>
          <div class="legend">${segs
            .filter(([k]) => st[k])
            .map(([k, c]) => html`<span><i style="background:${c}"></i>${REMINDER_STATE[k].label} ${st[k]}</span>`)}${
            pending.length ? html`<span><i style="background:var(--surface-3)"></i>Not sent ${pending.length}</span>` : ''
          }</div>
          <div class="remind__foot">
            <button type="button" class="btn btn--wa" data-action="today-send" ${pending.length ? '' : 'disabled'}>${icon('send', 16)} ${
              pending.length ? `Send ${plural(pending.length, 'reminder')}` : 'All reminders sent'
            }</button>
            ${offWa.length
              ? html`<span class="muted small">${plural(offWa.length, 'patient')} not on WhatsApp, call them: ${offWa
                  .slice(0, 3)
                  .map((a) => fullName(patient(a.patientId)))
                  .join(', ')}${offWa.length > 3 ? '…' : ''}</span>`
              : ''}
          </div>
        </div>`,
      );
    }

    function queue() {
      const t = now();
      const convs = db()
        .conversations.filter((c) => c.status === 'open' && c.messages.length)
        .sort((a, b) => (b.unread > 0) - (a.unread > 0) || lastAt(b) - lastAt(a))
        .slice(0, listMax());
      const waiting = db().conversations.filter(waitingOnUs).length;
      setHTML(
        R('queue'),
        html`<header class="card__head">
          <span class="card__icon is-green">${icon('wa', 16)}</span>
          <div class="grow"><h2 class="card__title">WhatsApp</h2><p class="card__sub">${unreadTotal()} unread · ${waiting} waiting on a reply</p></div>
          <a class="btn btn--sm btn--ghost" href="#/inbox" title="Inbox"><span class="btn__label">Inbox</span>${icon('chevR', 14)}</a>
        </header>
        <div class="qlist tile-fill">${
          convs.length
            ? convs.map((c) => {
                const p = patient(c.patientId);
                const last = lastMessage(c);
                return html`<a class="qitem ${c.unread ? 'is-unread' : ''}" href="#/inbox/${c.id}">
                  ${avatar(fullName(p), 'sm', p.id)}
                  <div class="grow">
                    <div class="row"><span class="qitem__name ellipsis grow">${fullName(p)}</span><time class="qitem__time">${chatTime(last.at, t)}</time></div>
                    <div class="row"><span class="qitem__text ellipsis grow">${last.dir === 'out' ? 'You: ' : last.dir === 'note' ? 'Note: ' : ''}${last.text}</span>${
                      c.unread ? html`<span class="unread">${c.unread}</span>` : ''
                    }</div>
                    ${c.labels.length ? html`<div class="row qitem__labels">${labelPills(c)}</div>` : ''}
                  </div>
                </a>`;
              })
            : empty('All caught up', 'New WhatsApp messages land here.', 'wa')
        }</div>`,
      );
    }

    // How far behind a clinician is running: the longest any patient booked with them
    // has been sitting past their slot (checked in, not yet called).
    function behind(list, t) {
      // Count from whichever came later, the slot or the check-in: early arrivals aren't the clinician's delay.
      const late = list.filter((a) => a.status === 'arrived' && a.start < t).reduce((m, a) => Math.max(m, t - Math.max(a.start, a.arrivedAt || a.start)), 0);
      return late > 5 * MIN ? late : 0;
    }

    function duty() {
      const t = now();
      const rows = db().clinicians.map((c) => {
        const list = apptsOn(t).filter((a) => a.clinicianId === c.id && a.status !== 'cancelled');
        const cap = capacityMins(t, c.id);
        const booked = list.reduce((s, a) => s + a.dur, 0);
        const current = list.find((a) => a.status === 'in_consult');
        const next = list.filter((a) => (a.status === 'booked' || a.status === 'confirmed' || a.status === 'arrived') && a.start >= t - 30 * MIN).sort((a, b) => a.start - b.start)[0];
        return { c, cap, load: cap ? Math.min(1, booked / cap) : 0, current, next, late: behind(list, t), free: cap ? nextFree(c.id, t) : null };
      });
      const late = rows.filter((r) => r.late).length;
      setHTML(
        R('duty'),
        html`<header class="card__head"><span class="card__icon is-violet">${icon('stethoscope', 16)}</span><div class="grow"><h2 class="card__title">Clinician load</h2><p class="card__sub">${
          rows.filter((r) => r.cap).length
        } of ${rows.length} working${late ? html` · <span class="flow-sub__now">${late} running late</span>` : ''}</p></div></header>
        <div class="duty tile-fill">${rows.map(
          (r) => html`<div class="duty__row${r.cap ? '' : ' is-off'}">
            ${avatar(r.c.name, 'sm', r.c.id)}
            <div class="grow">
              <div class="row"><span class="duty__name grow ellipsis">${r.c.name}</span><span class="duty__meta tnum">${r.cap ? `${pct(r.load)} booked` : 'Off'}</span></div>
              ${r.cap ? html`<div class="bar duty__bar"><span data-fill style="width:${(r.load * 100).toFixed(0)}%;background:var(--clin-${r.c.color})"></span></div>` : ''}
              <div class="duty__state">${
                !r.cap
                  ? html`<span class="muted">Not working today · ${r.c.room}</span>`
                  : r.current
                    ? html`<span class="duty__with">${icon('door', 13)} With ${fullName(patient(r.current.patientId))}</span>`
                    : html`<span class="duty__free">${icon('check', 13)} Free now · ${r.c.room}</span>`
              }</div>
              ${
                r.cap
                  ? html`<div class="duty__next"><span>${r.next ? `Next ${time(r.next.start)}` : 'No more visits today'}</span>${
                      r.late
                        ? html`<span class="duty__late">${icon('clock', 12)} ${dur(r.late)} behind</span>`
                        : html`<span class="muted">Gap at ${r.free ? time(r.free) : 'none'}</span>`
                    }</div>`
                  : ''
              }
            </div>
          </div>`,
        )}</div>`,
      );
    }

    function recalls() {
      const t = now();
      const list = recallsDue(t);
      // Coming due: last check-up between 351 and 365 days ago, so due inside the next two weeks.
      const soon = db().patients.filter((p) => p.consent !== 'opted_out' && p.lastCheckup && t - p.lastCheckup <= 365 * DAY && t - p.lastCheckup > 351 * DAY).length;
      setHTML(
        R('recalls'),
        html`<header class="card__head"><span class="card__icon is-amber">${icon('refresh', 16)}</span><div class="grow"><h2 class="card__title">Recalls due</h2><p class="card__sub">${num(
          list.length,
        )} overdue · ${num(soon)} due soon</p></div><a class="btn btn--sm btn--ghost" href="#/campaigns/new/recall" title="Send a recall broadcast"><span class="btn__label">Broadcast</span>${icon('chevR', 14)}</a></header>
        <div class="tile-fill">${
          list.length
            ? list.slice(0, listMax()).map((p) => {
                const over = Math.max(1, Math.floor((t - p.lastCheckup - 365 * DAY) / DAY));
                const why = p.conditions?.[0];
                return html`<div class="recall">
                  ${avatar(fullName(p), 'sm', p.id)}
                  <div class="grow recall__who"><a class="qitem__name ellipsis" href="#/patients/${p.id}">${fullName(p)}</a><span class="recall__why ellipsis">${why ? html`${why} · ` : ''}<b class="recall__over tnum">${over} d overdue</b></span></div>
                  ${
                    p.consent === 'opted_in'
                      ? html`<button type="button" class="btn btn--xs btn--wa-soft" data-action="recall-send" data-id="${p.id}" title="Send the yearly review template on WhatsApp" aria-label="Send ${fullName(p)} a recall on WhatsApp">${icon('wa', 13)}<span class="recall__send">Recall</span></button>`
                      : ''
                  }
                  <button type="button" class="btn btn--xs" data-action="recall-book" data-id="${p.id}">Book</button>
                </div>`;
              })
            : empty('Nobody overdue', 'Patients due a yearly review show up here.', 'refresh')
        }${list.length > listMax() ? html`<a class="lane__more recall__more" href="#/patients">+${num(list.length - listMax())} more overdue</a>` : ''}</div>`,
      );
    }

    // ---- Clinicians today: one row per clinician on an hour axis ----------------
    let tlFresh = true;
    const hourLabel = (ms) => {
      const h = new Date(ms).getHours();
      return `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;
    };
    function timeline() {
      const t = now();
      const day = hoursFor(t);
      const el = R('timeline');
      if (!day) {
        setHTML(
          el,
          html`<header class="card__head"><span class="card__icon is-violet">${icon('calendar', 16)}</span><div class="grow"><h2 class="card__title">Clinicians today</h2><p class="card__sub">The clinic is closed today</p></div></header>
          <div class="tile-fill">${empty('Closed today', `Next opening: ${longDay(nextWorkingDay(t))}.`, 'calendar')}</div>`,
        );
        return;
      }
      const span = day.close - day.open;
      const x = (ms) => Math.min(100, Math.max(0, ((ms - day.open) / span) * 100));
      const ticks = [];
      // Whole local hours (an epoch-hour step would land on :30 in some time zones).
      const first = new Date(day.open);
      first.setMinutes(0, 0, 0);
      if (+first < day.open) first.setHours(first.getHours() + 1);
      for (let d = first; +d <= day.close; d.setHours(d.getHours() + 1)) ticks.push(+d);
      const appts = apptsOn(t).filter((a) => a.status !== 'cancelled');
      const used = new Set();
      const rows = db()
        .clinicians.filter((c) => hoursFor(t, c.id))
        .map((c) => {
          const h = hoursFor(t, c.id);
          const list = appts.filter((a) => a.clinicianId === c.id).sort((a, b) => a.start - b.start);
          const booked = list.filter((a) => a.status !== 'no_show').reduce((s, a) => s + a.dur, 0);
          const cap = capacityMins(t, c.id);
          list.forEach((a) => used.add(a.type));
          const late = behind(list, t);
          return html`<div class="ctl__row">
            <div class="ctl__who">
              ${avatar(c.name, 'sm', c.id)}
              <div class="grow"><span class="ctl__name ellipsis">${c.short}</span><span class="ctl__load tnum">${pct(cap ? booked / cap : 0)} booked${late ? html` <span class="ctl__late" title="Running ${dur(late)} behind">${icon('clock', 11)}${Math.round(late / MIN)}m</span>` : ''}</span></div>
            </div>
            <div class="ctl__track" data-action="tl-slot" data-clin="${c.id}" title="Click an empty slot to book ${c.short}">
              <span class="ctl__past" style="width:${x(t).toFixed(2)}%"></span>
              ${h.lunch ? html`<span class="ctl__lunch" style="left:${x(h.lunch[0]).toFixed(2)}%;width:${(x(h.lunch[1]) - x(h.lunch[0])).toFixed(2)}%" title="Lunch"><span>Lunch</span></span>` : ''}
              ${list.map((a) => {
                const p = patient(a.patientId);
                const w = x(a.start + a.dur * MIN) - x(a.start);
                return html`<button type="button" class="ctl__blk is-${a.status}" data-action="flow-open" data-id="${a.id}" style="left:${x(a.start).toFixed(2)}%;width:${w.toFixed(2)}%;--c:${TYPE_COLOR[a.type] || 'var(--gray)'}" title="${time(a.start)} · ${fullName(p)} · ${a.type} · ${STATUS[a.status].label}"><span class="ellipsis">${p ? `${p.first} ${p.last[0]}.` : ''}</span></button>`;
              })}
              <span class="ctl__ghost" aria-hidden="true"><span></span></span>
            </div>
          </div>`;
        });
      const live = t > day.open && t < day.close;
      setHTML(
        el,
        html`<header class="card__head">
          <span class="card__icon is-violet">${icon('calendar', 16)}</span>
          <div class="grow"><h2 class="card__title">Clinicians today</h2><p class="card__sub">${time(day.open)} to ${time(day.close)} · ${plural(appts.length, 'visit')} booked · click a gap to book</p></div>
          <a class="btn btn--sm btn--ghost" href="#/schedule" title="Day view"><span class="btn__label">Day view</span>${icon('chevR', 14)}</a>
        </header>
        <div class="ctl-scroll tile-fill"><div class="ctl">
          <div class="ctl__axis"><span></span><div class="ctl__scale">${ticks.map((ms) => html`<span style="left:${x(ms).toFixed(2)}%">${hourLabel(ms)}</span>`)}</div></div>
          <div class="ctl__body">
            <div class="ctl__grid" aria-hidden="true">${ticks.map((ms) => html`<i style="left:${x(ms).toFixed(2)}%"></i>`)}</div>
            ${rows.length ? rows : html`<p class="muted small ctl__none">No clinicians working today.</p>`}
            ${live ? html`<div class="ctl__grid ctl__over"><div class="ctl__now" style="left:${x(t).toFixed(2)}%" role="img" aria-label="Now, ${time(t)}"><span class="tnum">${time(t)}</span></div></div>` : ''}
          </div>
        </div></div>
        <div class="legend ctl__legend">${Object.keys(TYPE_COLOR)
          .filter((k) => used.has(k))
          .map((k) => html`<span><i style="background:${TYPE_COLOR[k]}"></i>${k}</span>`)}<span class="ctl__key"><i class="ctl__key-lunch"></i>Lunch</span></div>`,
      );
      if (tlFresh && !reduced()) {
        tlFresh = false;
        gsap.from(el.querySelectorAll('.ctl__blk'), { scaleX: 0, transformOrigin: '0% 50%', duration: 0.55, ease: 'power3.out', stagger: 0.008, delay: 0.25, clearProps: 'transform' });
        const nowLine = el.querySelector('.ctl__now');
        if (nowLine) gsap.from(nowLine, { scaleY: 0, transformOrigin: '50% 0%', duration: 0.6, ease: 'power2.out', delay: 0.5, clearProps: 'transform' });
      }
      tlFresh = false;
    }

    // ---- Visits: seen and no-shows per open day ----------------------------------
    let trendData = null;
    function trend(grow = false) {
      const t = now();
      const t0 = startOfDay(t);
      const count = (from, to) => {
        const days = [];
        for (let d = addDays(t0, -from); d < addDays(t0, -to); d = addDays(d, 1)) if (isOpen(d)) days.push(d);
        return days;
      };
      const days = count(range, 0);
      const seen = days.map((d) => apptsOn(d).filter((a) => a.status === 'done').length);
      const miss = days.map((d) => apptsOn(d).filter((a) => a.status === 'no_show').length);
      const total = seen.reduce((s, v) => s + v, 0);
      const missed = miss.reduce((s, v) => s + v, 0);
      const before = count(range * 2, range).reduce((s, d) => s + apptsOn(d).filter((a) => a.status === 'done').length, 0);
      const change = before ? (total - before) / before : 0;
      const word = range === 14 ? '2 weeks' : '30 days';
      setHTML(
        R('trend'),
        html`<header class="card__head trend-head">
          <span class="card__icon">${icon('chart', 16)}</span>
          <div class="grow"><h2 class="card__title">Visits</h2><p class="card__sub">Patients seen and no-shows, last ${word}</p></div>
          <div class="trend-head__acts"><div class="seg seg--sm" role="group" aria-label="Range">${[
            [14, '2W'],
            [30, '30D'],
          ].map(([v, l]) => html`<button type="button" class="seg__btn ${range === v ? 'is-active' : ''}" data-action="trend-range" data-v="${v}" aria-pressed="${String(range === v)}">${l}</button>`)}</div>
          ${days.length ? html`<button type="button" class="btn btn--sm btn--ghost" data-action="trend-details" aria-label="Visits: open the details">Details</button>` : ''}
          <a class="btn btn--sm btn--ghost" href="#/reports" title="Reports"><span class="btn__label">Reports</span>${icon('chevR', 14)}</a></div>
        </header>
        <div class="card__body trend tile-fill">
          <div class="trend__head">
            <div><b class="trend__big tnum">${num(total)}</b><span>patients seen</span>${
              before
                ? Math.abs(change) < 0.005
                  ? html`<span class="delta">Level with the previous ${word}</span>`
                  : html`<span class="delta ${change > 0 ? 'delta--good' : 'delta--bad'}">${change > 0 ? '+' : ''}${pct(change, 0)} vs previous ${word}</span>`
                : ''
            }</div>
            <div><b class="trend__big tnum">${pct(total + missed ? missed / (total + missed) : 0, 1)}</b><span>no-shows (${num(missed)})</span></div>
            <div class="legend trend__legend"><span><i style="background:var(--primary)"></i>Seen</span><span><i style="background:var(--red)"></i>No-shows</span></div>
          </div>
          ${days.length ? html`<div class="trend__chart"></div>` : empty('No visits yet', 'Seen patients will chart here.', 'chart')}
        </div>`,
      );
      trendData = days.length ? { days, seen, miss, word } : null;
      drawTrend(true);
      if (grow) growCharts(R('trend'));
    }
    // The chart is drawn at the size of its box, so resizing the card gives a bigger chart
    // with the same text size, not a stretched picture.
    function drawTrend(force = false) {
      const box = R('trend').querySelector('.trend__chart');
      if (!box || !trendData) return;
      const w = Math.max(260, Math.round(box.clientWidth));
      const h = Math.max(130, Math.round(box.clientHeight || 210));
      const size = `${w}x${h}`;
      if (!force && box.dataset.size === size) return;
      box.dataset.size = size;
      const { days, seen, miss, word } = trendData;
      setHTML(
        box,
        lineChart({
          labels: days.map((d) => date(d)),
          series: [
            { name: 'Seen', values: seen, color: 'var(--primary)' },
            { name: 'No-shows', values: miss, color: 'var(--red)', area: false, dots: w / days.length > 26 },
          ],
          width: w,
          height: h,
          labelEvery: Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor(w / 78)))),
          title: `Patients seen and no-shows per day, last ${word}`,
        }),
      );
    }

    // On the grid, lists scroll inside their card; stacked on a phone they stay short.
    const listMax = () => (grid?.mode === 'stack' ? 5 : 12);

    // ---- Arrange mode bar -----------------------------------------------------------
    function arrangeBar() {
      const bar = R('arrange');
      if (!grid?.editing) {
        bar.hidden = true;
        return;
      }
      const opening = bar.hidden;
      bar.hidden = false;
      setHTML(
        bar,
        html`<span class="arrange__ico">${icon('sliders', 16)}</span>
          <div class="arrange__text"><b>Arrange your Today page</b><span>Drag a card to move it, or drag its right or bottom edge to resize it. Double-click the bottom edge to fit the content.</span></div>
          <div class="arrange__actions">
            <button type="button" class="btn btn--sm btn--ghost" data-action="layout-reset" ${grid.isDefault() ? 'disabled' : ''}>${icon('refresh', 14)} Reset layout</button>
            <button type="button" class="btn btn--sm" data-action="layout-cancel">Cancel</button>
            <button type="button" class="btn btn--sm btn--primary" data-action="layout-done">${icon('check', 14)} Done</button>
          </div>`,
      );
      if (opening) popIn(bar, { y: -8, scale: 0.99 });
    }

    // ---- Team activity -------------------------------------------------------------
    const seenAct = new Set();
    let actPrimed = false;
    function activity() {
      const s = db();
      const t = now();
      const all = (s.activity || []).filter((e) => e.at <= t && (!actMine || e.by === s.meta.userId));
      const list = all.slice(0, actMore ? 16 : 7);
      const who = (by) => (by === s.meta.userId ? 'You' : by ? (member(by)?.name || 'Someone').replace(/^(Dr\.|Nurse)\s+/, '').split(' ')[0] : 'Automation');
      const line = (e) => {
        const [pre, post = ''] = e.text.split('{p}');
        return html`<b>${who(e.by)}</b> ${pre}${e.p ? (e.href ? html`<a href="${e.href}">${e.p}</a>` : html`<b>${e.p}</b>`) : ''}${post}`;
      };
      setHTML(
        R('activity'),
        html`<header class="card__head">
          <span class="card__icon is-green">${icon('users', 16)}</span>
          <div class="grow"><h2 class="card__title">Team activity</h2><p class="card__sub">What the front desk did recently</p></div>
          <div class="seg seg--sm" role="group" aria-label="Whose activity">${[
            ['all', 'All'],
            ['mine', 'Mine'],
          ].map(([v, l]) => html`<button type="button" class="seg__btn ${(v === 'mine') === actMine ? 'is-active' : ''}" data-action="act-mine" data-v="${v}" aria-pressed="${String((v === 'mine') === actMine)}">${l}</button>`)}</div>
        </header>
        <ol class="act tile-fill">${
          list.length
            ? list.map(
                (e) => html`<li class="act__row" data-act="${e.id}">
                  <span class="act__ico act__ico--${e.by ? 'person' : 'auto'}">${icon(e.ico || 'activity', 14)}</span>
                  <p class="act__text">${line(e)}</p>
                  <time class="act__time" datetime="${new Date(e.at).toISOString()}" title="${longDay(e.at)}, ${time(e.at)}">${rel(e.at, t)}</time>
                </li>`,
              )
            : html`<li class="act__empty">${empty(actMine ? 'Nothing from you yet' : 'No activity yet', 'Check-ins, replies and bookings show up here as they happen.', 'activity')}</li>`
        }</ol>
        ${all.length > 7 ? html`<button type="button" class="act__more" data-action="act-more">${actMore ? 'Show less' : `Show ${Math.min(16, all.length) - 7} more`}</button>` : ''}`,
      );
      // Entries that arrived since the last render rise in; the first render stays still.
      const fresh = [];
      R('activity')
        .querySelectorAll('[data-act]')
        .forEach((row) => {
          if (actPrimed && !seenAct.has(row.dataset.act)) {
            row.classList.add('is-new');
            fresh.push(row);
          }
          seenAct.add(row.dataset.act);
        });
      actPrimed = true;
      if (fresh.length) rise(fresh, { y: -6 });
    }

    function render() {
      header();
      arrangeBar();
      stats();
      board();
      tomorrow();
      queue();
      duty();
      recalls();
      timeline();
      trend();
      activity();
      if (moved) {
        travel(root.querySelector(`[data-flow="${moved.id}"]`), moved.from);
        moved = null;
      }
    }

    // Cards on a grid people can rearrange. Built before the first render so the header
    // knows whether to offer Customize (not when the cards are stacked on a narrow screen).
    let grid = null;
    grid = tiles(root.querySelector('[data-tiles]'), {
      page: 'today',
      defs: TILES,
      onMode: () => {
        if (!grid) return;
        header();
        queue();
        recalls();
      },
      onEdit: () => {
        header();
        arrangeBar();
      },
    });
    const escape = (e) => {
      if (e.key === 'Escape' && grid.editing && !document.querySelector('.overlay, .popover')) grid.stop(false);
    };
    document.addEventListener('keydown', escape);
    let chartRaf = 0;
    const chartRo = new ResizeObserver(() => {
      cancelAnimationFrame(chartRaf);
      chartRaf = requestAnimationFrame(() => drawTrend());
    });
    chartRo.observe(root.querySelector('[data-tile="trend"]'));

    const timer = setInterval(render, 30_000);
    render();
    // Charts and load bars grow in once, with the page entrance.
    growCharts(R('trend'));
    growCharts(R('duty'));
    return {
      refresh: render,
      unmount() {
        clearInterval(timer);
        off();
        grid.destroy();
        chartRo.disconnect();
        cancelAnimationFrame(chartRaf);
        document.removeEventListener('keydown', escape);
        root.removeEventListener('pointermove', ghostMove);
        root.removeEventListener('pointerout', ghostOut);
      },
    };
  },
};
