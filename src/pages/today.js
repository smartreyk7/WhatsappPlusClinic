import { html, setHTML, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, longDay, shortDay, chatTime, dur, pct, plural, daysBetween, MIN, DAY } from '../core/format.js';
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
} from '../core/select.js';
import { setApptStatus, pendingReminders, sendReminders, sendBlock } from '../core/ops.js';
import { pill, avatar, empty, stat, labelPills } from '../core/ui.js';
import { REMINDER_STATE } from '../data/defs.js';
import { popIn } from '../core/anim.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { newAppointment, sendTemplateModal, apptDrawer } from '../ui/forms.js';

let moved = null;

const greeting = (t) => {
  const h = new Date(t).getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
const dayWord = (day, t) => (daysBetween(t, day) === 1 ? 'tomorrow' : shortDay(day));

export default {
  mount(root) {
    root.innerHTML = String(html`
      <section class="stats" data-anim data-region="stats"></section>
      <div class="today-grid">
        <div class="today-main">
          <section class="card" data-anim>
            <header class="card__head">
              <span class="card__icon">${icon('activity', 16)}</span>
              <div class="grow"><h2 class="card__title">Front desk</h2><p class="card__sub" data-region="flow-sub"></p></div>
              <a class="btn btn--sm btn--ghost" href="#/schedule">Full schedule ${icon('chevR', 14)}</a>
            </header>
            <div class="board" data-region="board"></div>
          </section>
          <section class="card" data-anim data-region="tomorrow"></section>
        </div>
        <aside class="today-side">
          <section class="card" data-anim data-region="queue"></section>
          <section class="card" data-anim data-region="duty"></section>
          <section class="card" data-anim data-region="recalls"></section>
        </aside>
      </div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);

    const move = (id, status, verb) => {
      const a = db().appointments.find((x) => x.id === id);
      if (!a) return;
      const undo = setApptStatus(id, status);
      moved = id;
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
    });

    function header() {
      const t = now();
      const day = nextWorkingDay(t);
      const pending = pendingReminders(day).length;
      setHeader({
        title: `${greeting(t)}, ${me().name.split(' ')[0]}`,
        sub: `${longDay(t)} · ${db().clinic.name}`,
        actions: html`<button type="button" class="btn" data-action="today-new">${icon('calendarPlus', 16)} New appointment</button>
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
      setHTML(R('stats'), [
        stat({ label: 'Visits today', ico: 'calendar', tone: 'indigo', value: list.length, count: list.length, note: `${seen} seen · ${toCome} still to come` }),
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
      ]);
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
      setHTML(R('flow-sub'), `${expected.length} expected · ${waiting.length} waiting · ${consult.length} with a clinician`);

      const card = (a, foot, late = false) => {
        const p = patient(a.patientId);
        return html`<article class="flow${late ? ' is-late' : ''}" data-flow="${a.id}">
          <div class="flow__top">
            <a class="flow__name ellipsis" href="#/patients/${p.id}" title="${fullName(p)}">${fullName(p)}</a>
            <button type="button" class="flow__meta" data-action="flow-open" data-id="${a.id}" title="Open appointment">${time(a.start)} · ${clinician(a.clinicianId).short}</button>
          </div>
          <div class="flow__foot">${foot}</div>
        </article>`;
      };
      const column = (title, color, count, cards, more = '') =>
        html`<div class="board__col"><div class="board__head"><span class="board__dot" style="background:${color}"></span>${title}<span class="board__count">${count}</span></div>${
          cards.length ? cards : html`<div class="board__empty">Nobody here</div>`
        }${more}</div>`;

      const expectedCards = expected.slice(0, 6).map((a) => {
        const late = a.start < t - 10 * MIN;
        const badge = late ? pill('Late', 'red', { dot: true }) : a.status === 'confirmed' ? pill('Confirmed', 'green', { dot: true }) : pill('Unconfirmed', 'gray', { dot: true });
        return card(
          a,
          html`${badge}<span class="row tight">${late ? html`<button type="button" class="btn btn--xs btn--ghost" data-action="flow-noshow" data-id="${a.id}">No-show</button>` : ''}<button type="button" class="btn btn--xs" data-action="flow-checkin" data-id="${a.id}">${icon('login', 13)} Check in</button></span>`,
          late,
        );
      });
      const waitingCards = waiting.map((a) => {
        const w = t - a.arrivedAt;
        return card(a, html`${pill(dur(w), w > 15 * MIN ? 'red' : 'amber', { ico: 'clock' })}<button type="button" class="btn btn--xs btn--primary" data-action="flow-callin" data-id="${a.id}">${icon('door', 13)} Call in</button>`);
      });
      const consultCards = consult.map((a) =>
        card(a, html`${pill(clinician(a.clinicianId).room, 'indigo')}<button type="button" class="btn btn--xs" data-action="flow-finish" data-id="${a.id}">${icon('check', 13)} Finish</button>`),
      );
      const doneCards = done.slice(0, 4).map((a) => card(a, a.status === 'no_show' ? pill('No-show', 'red', { dot: true }) : pill(`Seen ${a.finishedAt ? time(a.finishedAt) : ''}`.trim(), 'gray', { ico: 'check' })));

      setHTML(R('board'), [
        column('Expected', 'var(--sky)', expected.length, expectedCards, expected.length > 6 ? html`<a class="board__more" href="#/schedule">+${expected.length - 6} more today</a>` : ''),
        column('Waiting room', 'var(--amber)', waiting.length, waitingCards),
        column('With a clinician', 'var(--primary)', consult.length, consultCards),
        column('Seen', 'var(--wa)', done.length, doneCards, done.length > 4 ? html`<a class="board__more" href="#/schedule">+${done.length - 4} more</a>` : ''),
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
          <a class="btn btn--sm btn--ghost" href="#/settings/reminders">Settings ${icon('chevR', 14)}</a>
        </header>
        <div class="card__body remind">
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
        .slice(0, 5);
      const waiting = db().conversations.filter(waitingOnUs).length;
      setHTML(
        R('queue'),
        html`<header class="card__head">
          <span class="card__icon is-green">${icon('wa', 16)}</span>
          <div class="grow"><h2 class="card__title">WhatsApp</h2><p class="card__sub">${unreadTotal()} unread · ${waiting} waiting on a reply</p></div>
          <a class="btn btn--sm btn--ghost" href="#/inbox">Inbox ${icon('chevR', 14)}</a>
        </header>
        <div class="qlist">${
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

    function duty() {
      const t = now();
      const rows = db().clinicians.map((c) => {
        const list = apptsOn(t).filter((a) => a.clinicianId === c.id && a.status !== 'cancelled');
        const cap = capacityMins(t, c.id);
        const booked = list.reduce((s, a) => s + a.dur, 0);
        const current = list.find((a) => a.status === 'in_consult');
        return { c, cap, load: cap ? Math.min(1, booked / cap) : 0, current, free: cap ? nextFree(c.id, t) : null };
      });
      setHTML(
        R('duty'),
        html`<header class="card__head"><span class="card__icon is-violet">${icon('stethoscope', 16)}</span><div class="grow"><h2 class="card__title">Clinicians today</h2><p class="card__sub">${
          rows.filter((r) => r.cap).length
        } of ${rows.length} working</p></div></header>
        <div class="duty">${rows.map(
          (r) => html`<div class="duty__row">
            ${avatar(r.c.name, 'sm', r.c.id)}
            <div class="grow">
              <div class="row"><span class="duty__name grow ellipsis">${r.c.name}</span><span class="duty__meta tnum">${r.cap ? pct(r.load) : 'Off'}</span></div>
              <div class="duty__meta">${r.c.role} · ${r.c.room}</div>
              ${r.cap ? html`<div class="bar duty__bar"><span style="width:${(r.load * 100).toFixed(0)}%;background:var(--clin-${r.c.color})"></span></div>` : ''}
              <div class="duty__state" style="margin-top:6px">${
                !r.cap
                  ? html`<span class="muted">Not working today</span>`
                  : r.current
                    ? html`<span style="color:var(--primary)">${icon('door', 13)} With ${fullName(patient(r.current.patientId))}</span>`
                    : html`<span style="color:var(--wa)">${icon('check', 13)} Free now</span>`
              }${r.cap ? html`<span class="muted"> · next gap ${r.free ? time(r.free) : 'none today'}</span>` : ''}</div>
            </div>
          </div>`,
        )}</div>`,
      );
    }

    function recalls() {
      const t = now();
      const list = recallsDue(t);
      setHTML(
        R('recalls'),
        html`<header class="card__head"><span class="card__icon is-amber">${icon('refresh', 16)}</span><div class="grow"><h2 class="card__title">Recalls due</h2><p class="card__sub">${plural(
          list.length,
          'patient',
        )} overdue for a yearly review</p></div><a class="btn btn--sm btn--ghost" href="#/campaigns">Broadcast ${icon('chevR', 14)}</a></header>
        <div>${list.slice(0, 5).map((p) => {
          const months = Math.floor((t - p.lastCheckup) / (30.4 * DAY));
          return html`<div class="recall">
            ${avatar(fullName(p), 'sm', p.id)}
            <div class="grow"><a class="qitem__name ellipsis" style="display:block;text-decoration:none" href="#/patients/${p.id}">${fullName(p)}</a><span class="muted small">Last check-up ${months} months ago</span></div>
            ${p.consent === 'opted_in' ? html`<button type="button" class="btn btn--xs btn--ghost" data-action="recall-send" data-id="${p.id}" title="Send recall on WhatsApp">${icon('wa', 14)}</button>` : ''}
            <button type="button" class="btn btn--xs" data-action="recall-book" data-id="${p.id}">Book</button>
          </div>`;
        })}</div>`,
      );
    }

    function render() {
      header();
      stats();
      board();
      tomorrow();
      queue();
      duty();
      recalls();
      if (moved) {
        popIn(root.querySelector(`[data-flow="${moved}"]`), { scale: 0.94, y: -6 });
        moved = null;
      }
    }

    const timer = setInterval(render, 30_000);
    render();
    return {
      refresh: render,
      unmount() {
        clearInterval(timer);
        off();
      },
    };
  },
};
