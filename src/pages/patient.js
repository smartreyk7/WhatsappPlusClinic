import { html, setHTML, onAll, keepInputs } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db, loadAppointments, appointmentsLoaded } from '../core/store.js';
import { LIVE } from '../config.js';
import { now } from '../core/clock.js';
import { time, date, dateY, shortDay, weekday, monthYear, age, chatTime, phoneDigits, plural, MIN, DAY } from '../core/format.js';
import { patient, clinician, fullName, apptsFor, conversationFor, lastVisit, nextVisit, upcoming, windowLeft, authorName } from '../core/select.js';
import { ensureConversation, setConsent, setTag, addPatientNote, setApptStatus, sendReminderFor } from '../core/ops.js';
import { avatar, pill, empty, tagPills, statusPill, ticks } from '../core/ui.js';
import { TAGS, CONSENT, REMINDER_STATE } from '../data/defs.js';
import { enter } from '../core/anim.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { openPopover, confirmDialog } from '../ui/overlay.js';
import { newAppointment, newPatient, sendTemplateModal, apptDrawer } from '../ui/forms.js';

let tl = 'all';
const SEX = { F: 'Female', M: 'Male', X: 'Other' };
const YEAR = 365 * DAY;

/**
 * Where the patient stands with their yearly review: booked, overdue, due soon, or later.
 * A review falls due twelve months after the last check-up, the same rule as Recalls due.
 */
function recallBlock(p, t) {
  const booked = upcoming(p.id, t).find((a) => a.type === 'Annual check-up');
  const box = (tone, ico, title, sub, acts = '') =>
    html`<div class="recall ${tone}"><span class="recall__ico">${icon(ico, 16)}</span><div class="recall__text"><div class="recall__title">${title}</div><div class="recall__sub">${sub}</div></div>${acts ? html`<div class="recall__acts">${acts}</div>` : ''}</div>`;
  const bookBtn = html`<button type="button" class="btn btn--xs" data-action="pf-book-review">${icon('calendarPlus', 13)} Book check-up</button>`;
  if (booked) return box('is-booked', 'calendar', `Yearly review booked for ${shortDay(booked.start)}`, `${time(booked.start)} with ${clinician(booked.clinicianId).short}`);
  if (!p.lastCheckup) return box('', 'refresh', 'No yearly review on file', `${p.first} hasn't had a check-up here yet.`, bookBtn);
  const dueAt = p.lastCheckup + YEAR;
  // Dates in another year carry the year, so an old due date can't be read as an upcoming one.
  const when = (x) => (new Date(x).getFullYear() === new Date(t).getFullYear() ? date(x) : dateY(x));
  const days = Math.ceil((dueAt - t) / DAY);
  const conv = conversationFor(p.id);
  const sent = conv?.messages.filter((m) => m.template === 'annual_review_due' && m.at >= dueAt - 30 * DAY).pop();
  const tplOk = db().templates.some((x) => x.name === 'annual_review_due' && x.status === 'approved');
  const sendBtn =
    p.consent === 'opted_in' && tplOk
      ? html`<button type="button" class="btn btn--xs btn--wa" data-action="pf-recall">${icon('send', 12)} ${sent ? 'Send again' : 'Send recall'}</button>`
      : '';
  if (days <= 0)
    return box(
      'is-late',
      'refresh',
      `Yearly review overdue since ${when(dueAt)}`,
      sent ? `Recall sent ${when(sent.at)}, nothing booked yet` : `${-days === 0 ? 'Due today' : `${plural(-days, 'day')} overdue`}`,
      [sendBtn, bookBtn],
    );
  if (days <= 30) return box('', 'refresh', `Yearly review due ${when(dueAt)}`, sent ? `In ${plural(days, 'day')} · recall sent ${when(sent.at)}` : `In ${plural(days, 'day')}`, [sendBtn, bookBtn]);
  return box('', 'refresh', `Next yearly review ${dateY(dueAt)}`, `Last check-up ${dateY(p.lastCheckup)}`);
}

export default {
  mount(root, params) {
    let id = params.id;
    let tlLimit = 25;
    let asked = ''; // live: the patient whose visits were last asked for, until they arrive
    let failed = false;

    // Live: the bootstrap holds only part of a patient's visits. Asked again after a refused save reloads it.
    function loadHistory() {
      if (!LIVE || asked === id || appointmentsLoaded({ patient: id })) return;
      const pid = (asked = id);
      failed = false;
      loadAppointments({ patient: pid }).then(
        () => asked === pid && (asked = ''),
        () => {
          if (id !== pid) return; // stays asked: no new try until the page is opened again
          failed = true;
          toast("Couldn't load older visits. Try again.", { tone: 'warn' });
          timeline();
        },
      );
    }

    function render() {
      const p = patient(id);
      if (!p) {
        setHeader({ title: 'Patient not found' });
        root.innerHTML = String(empty('This patient does not exist', 'They may have been removed, or the link is wrong.', 'users', html`<a class="btn" style="margin-top:10px" href="#/patients">Back to patients</a>`));
        return;
      }
      const t = now();
      const conv = conversationFor(p.id);
      const visits = apptsFor(p.id);
      const recent = visits.filter((a) => a.start > t - YEAR && a.start <= t);
      const lv = lastVisit(p.id, t);
      const nv = nextVisit(p.id, t);
      const up = upcoming(p.id, t);
      const clin = clinician(p.clinicianId);

      setHeader({
        title: fullName(p),
        sub: `${age(p.dob, t)} · ${SEX[p.sex] || 'Other'} · born ${dateY(p.dob)} · patient since ${monthYear(p.createdAt)}`,
        actions: html`<button type="button" class="btn btn--icon" data-action="pf-more" aria-label="More actions">${icon('more', 18)}</button>
          <button type="button" class="btn btn--wa" data-action="pf-message">${icon('wa', 16)} Message</button>
          <button type="button" class="btn btn--primary" data-action="pf-book">${icon('calendarPlus', 16)} Book appointment</button>`,
      });

      const msgs = conv ? conv.messages.filter((m) => m.dir !== 'note').slice(-3) : [];
      const left = conv ? windowLeft(conv, t) : -1;

      root.innerHTML = String(html`<div class="profile">
        <aside class="profile__side">
          <section class="card" data-anim>
            <div class="id-card">
              ${avatar(fullName(p), 'xl', p.id)}
              <div class="id-card__name">${fullName(p)}</div>
              <div class="id-card__meta">${age(p.dob, t)} · ${SEX[p.sex] || 'Other'} · ${p.language}</div>
              <div class="id-card__row">${tagPills(p)}<button type="button" class="btn btn--xs btn--ghost" data-action="pf-tags">${icon('tag', 13)} ${p.tags.length ? 'Edit tags' : 'Add tags'}</button></div>
              ${p.allergies.length ? html`<div class="banner banner--red" style="width:100%;margin-top:6px">${icon('alert', 16)} Allergy: ${p.allergies.join(', ')}</div>` : ''}
              <div class="id-card__consent">
                <div class="grow"><div class="field__label">WhatsApp consent</div><div class="muted small">${
                  p.consent === 'opted_in' && p.consentAt ? `Opted in ${dateY(p.consentAt)}` : p.consent === 'pending' ? 'Ask before messaging' : 'Do not message'
                }</div></div>
                <select class="select select--sm select--auto" name="consent" data-change="pf-consent" aria-label="WhatsApp consent">${Object.entries(CONSENT).map(
                  ([k, d]) => html`<option value="${k}" ${p.consent === k ? 'selected' : ''}>${d.label}</option>`,
                )}</select>
              </div>
            </div>
          </section>
          <section class="card" data-anim>
            <header class="card__head"><h2 class="card__title grow">Contact</h2><button type="button" class="btn btn--xs btn--ghost" data-action="pf-edit">${icon('edit', 13)} Edit</button></header>
            <div class="card__body"><dl class="dl">
              <dt>${icon('phone', 15)} Mobile</dt><dd><span class="row tight" style="justify-content:flex-end"><a class="dl-link" href="tel:+${phoneDigits(p.phone)}">${p.phone}</a><button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="pf-copy" title="Copy number" aria-label="Copy number">${icon('copy', 13)}</button></span></dd>
              <dt>${icon('mail', 15)} Email</dt><dd class="dl-clip">${p.email ? html`<a class="dl-link" href="mailto:${p.email}" title="${p.email}">${p.email}</a>` : '—'}</dd>
              <dt>${icon('pin', 15)} City</dt><dd>${p.city || '—'}</dd>
              <dt>${icon('globe', 15)} Language</dt><dd>${p.language}</dd>
              <dt>${icon('stethoscope', 15)} Clinician</dt><dd>${clin?.name}</dd>
            </dl></div>
          </section>
          <section class="card" data-anim>
            <header class="card__head"><h2 class="card__title">Clinical summary</h2></header>
            <div class="card__body col" style="gap:12px">
              <div><div class="side-sec__title">Conditions</div>${p.conditions.length ? html`<div class="row wrap tight">${p.conditions.map((c) => pill(c, 'violet'))}</div>` : html`<p class="muted small">None recorded.</p>`}</div>
              <div><div class="side-sec__title">Allergies</div>${p.allergies.length ? html`<div class="row wrap tight">${p.allergies.map((c) => pill(c, 'red', { ico: 'alert' }))}</div>` : html`<p class="muted small">No known allergies.</p>`}</div>
              <div><div class="side-sec__title">Yearly review</div>${recallBlock(p, t)}</div>
            </div>
          </section>
        </aside>

        <div class="profile__main">
          <section class="stats" data-anim>
            <div class="stat"><div class="stat__label">Visits · 12 months</div><div class="stat__value tnum">${recent.filter((a) => a.status === 'done').length}</div></div>
            <div class="stat"><div class="stat__label">No-shows</div><div class="stat__value tnum">${visits.filter((a) => a.status === 'no_show').length}</div></div>
            <div class="stat"><div class="stat__label">Last visit</div><div class="stat__value" style="font-size:20px">${lv ? date(lv.start) : '—'}</div><div class="stat__note">${lv ? `${Math.round((t - lv.start) / DAY)} days ago` : 'No visits yet'}</div></div>
            <div class="stat"><div class="stat__label">Next visit</div><div class="stat__value" style="font-size:20px">${nv ? shortDay(nv.start) : '—'}</div><div class="stat__note">${nv ? `${time(nv.start)} · ${clinician(nv.clinicianId).short}` : 'Nothing booked'}</div></div>
          </section>

          <div class="profile-row">
            <section class="card" data-anim>
              <header class="card__head"><span class="card__icon">${icon('calendar', 16)}</span><h2 class="card__title grow">Upcoming</h2><button type="button" class="btn btn--xs" data-action="pf-book">${icon('plus', 13)} Book</button></header>
              ${up.length
                ? up.slice(0, 4).map((a) => {
                    const c = clinician(a.clinicianId);
                    const rem = a.reminder ? REMINDER_STATE[a.reminder.state] : null;
                    return html`<div class="upc">
                      <div class="upc__date"><span>${new Date(a.start).toLocaleDateString('en-US', { month: 'short' })}</span><b>${new Date(a.start).getDate()}</b><span>${weekday(a.start)}</span></div>
                      <div class="upc__body">
                        <button type="button" class="upc__main" data-action="pf-appt" data-id="${a.id}">
                          <span class="upc__title"><span class="strong">${a.type}</span>${statusPill(a)}</span>
                          <span class="muted small">${time(a.start)} – ${time(a.start + a.dur * MIN)} · ${c.short} · ${c.room}</span>
                        </button>
                        <div class="upc__rem">${
                          rem
                            ? html`${icon('wa', 13)}<span>Reminder</span>${pill(rem.label, rem.tone, { sm: true })}<span class="muted">${chatTime(a.reminder.sentAt, t)}</span>`
                            : html`${icon('clock', 13)}<span class="muted">No reminder yet</span>${
                                p.consent === 'opted_in' ? html`<button type="button" class="btn btn--xs btn--wa" data-action="pf-remind" data-id="${a.id}">${icon('send', 12)} Send reminder</button>` : ''
                              }`
                        }</div>
                      </div>
                      <div class="upc__acts">
                        <button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="pf-resched" data-id="${a.id}" title="Reschedule" aria-label="Reschedule">${icon('calendar', 14)}</button>
                        <button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="pf-cancel" data-id="${a.id}" title="Cancel" aria-label="Cancel appointment">${icon('x', 14)}</button>
                      </div>
                    </div>`;
                  })
                : empty('No upcoming visits', `Book ${p.first}'s next visit and confirm it on WhatsApp.`, 'calendar')}
            </section>

            <section class="card" data-anim>
              <header class="card__head"><span class="card__icon is-green">${icon('wa', 16)}</span><div class="grow"><h2 class="card__title">WhatsApp</h2><p class="card__sub">${
                conv ? (left > 0 ? `Reply window open · ${Math.floor(left / (60 * MIN))} h left` : 'Reply window closed') : 'No conversation yet'
              }</p></div><button type="button" class="btn btn--xs" data-action="pf-message">${conv ? 'Open chat' : 'Start chat'}</button></header>
              ${msgs.length
                ? html`<div class="chat-mini wa-preview" style="border-radius:0 0 var(--r-lg) var(--r-lg)">${msgs.map(
                    (m) => html`<div class="msg msg--${m.dir}"><div class="msg__bubble"><div class="msg__text">${m.text}</div><div class="msg__meta">${chatTime(m.at, t)}${m.dir === 'out' ? ticks(m.status) : ''}</div></div></div>`,
                  )}</div>`
                : empty('No messages', p.consent === 'opted_in' ? 'Send an approved template to start the conversation.' : `${p.first} hasn't opted in to WhatsApp yet.`, 'wa')}
            </section>
          </div>

          <section class="card" data-anim>
            <header class="card__head"><span class="card__icon is-violet">${icon('activity', 16)}</span><h2 class="card__title grow">Timeline</h2><div class="seg seg--sm" data-region="tl-seg"></div></header>
            <div class="note-box">
              <textarea class="textarea" data-persist="pf-note" placeholder="Add a note for the team…" aria-label="New note" rows="1"></textarea>
              <button type="button" class="btn" data-action="pf-note">${icon('note', 15)} Add note</button>
            </div>
            <div class="timeline" data-region="timeline"></div>
          </section>
        </div>
      </div>`);
      loadHistory();
      timeline();
    }

    function timeline() {
      const p = patient(id);
      if (!p) return;
      const t = now();
      const conv = conversationFor(p.id);
      const all = [
        ...apptsFor(p.id)
          .filter((a) => a.start <= t || ['done', 'no_show', 'cancelled'].includes(a.status))
          .map((a) => ({ kind: 'visits', at: a.start, a })),
        ...(conv ? conv.messages.filter((m) => m.dir !== 'note').map((m) => ({ kind: 'messages', at: m.at, m })) : []),
        ...p.notes.map((n) => ({ kind: 'notes', at: n.at, n })),
        ...(conv ? conv.messages.filter((m) => m.dir === 'note').map((m) => ({ kind: 'notes', at: m.at, n: { text: m.text, authorId: m.authorId, chat: true } })) : []),
      ].sort((a, b) => b.at - a.at);
      const counts = { all: all.length, visits: 0, messages: 0, notes: 0 };
      all.forEach((i) => counts[i.kind]++);
      setHTML(
        root.querySelector('[data-region="tl-seg"]'),
        [
          ['all', 'All'],
          ['visits', 'Visits'],
          ['messages', 'Messages'],
          ['notes', 'Notes'],
        ].map(([k, l]) => html`<button type="button" class="seg__btn ${tl === k ? 'is-active' : ''}" data-action="pf-tl" data-f="${k}">${l}<span class="seg__count">${counts[k]}</span></button>`),
      );
      const list = all.filter((i) => tl === 'all' || i.kind === tl);
      const loading = LIVE && !failed && !appointmentsLoaded({ patient: id }) && (tl === 'all' || tl === 'visits');
      const note = (title) => html`<div style="padding:8px 0 16px">${empty(title, '', 'activity')}</div>`;
      const row = (ico, tone, title, sub, right) =>
        html`<div class="tl"><span class="tl__ico ${tone ? `is-${tone}` : ''}">${icon(ico, 15)}</span><div style="min-width:0"><div class="tl__title">${title}</div>${sub ? html`<div class="tl__sub">${sub}</div>` : ''}</div><div class="tl__right">${right}</div></div>`;
      const item = (i) => {
        if (i.kind === 'visits') {
          const a = i.a;
          return row(
            'calendar',
            a.status === 'no_show' ? 'red' : a.status === 'done' ? 'indigo' : '',
            html`<button type="button" class="link" style="color:inherit" data-action="pf-appt" data-id="${a.id}">${a.type} with ${clinician(a.clinicianId).short}</button>`,
            a.reason,
            html`<span>${date(a.start)}, ${time(a.start)}</span>${statusPill(a)}`,
          );
        }
        if (i.kind === 'messages') {
          const m = i.m;
          const title = m.dir === 'in' ? `${patient(id).first} wrote` : m.template ? `Template ${m.template} sent` : m.auto ? 'Automatic reply sent' : `${authorName(m.authorId)} replied`;
          return row(m.dir === 'in' ? 'inbox' : 'wa', 'green', title, m.text, html`<span>${date(m.at)}, ${time(m.at)}</span>`);
        }
        return row('note', 'amber', `Note by ${authorName(i.n.authorId)}${i.n.chat ? ' (in chat)' : ''}`, i.n.text, html`<span>${date(i.at)}, ${time(i.at)}</span>`);
      };
      setHTML(
        root.querySelector('[data-region="timeline"]'),
        list.length || loading
          ? [
              loading ? note('Loading visits…') : '',
              ...list.slice(0, tlLimit).map((i, n, arr) => {
                const month = monthYear(i.at);
                const head = n === 0 || monthYear(arr[n - 1].at) !== month ? html`<div class="tl-month">${month}</div>` : '';
                return html`${head}${item(i)}`;
              }),
              list.length > tlLimit ? html`<div style="padding:12px 0;text-align:center"><button type="button" class="btn btn--sm" data-action="pf-tl-more">Show more</button></div>` : '',
            ]
          : note('Nothing here yet'),
      );
    }

    const off = onAll({
      click: {
        'pf-message': () => {
          location.hash = `#/inbox/${ensureConversation(id)}`;
        },
        'pf-book': () => newAppointment({ patientId: id }),
        'pf-edit': () => newPatient(id),
        'pf-appt': (el) => apptDrawer(el.dataset.id),
        'pf-resched': (el) => newAppointment({ editId: el.dataset.id }),
        'pf-cancel': async (el) => {
          const a = db().appointments.find((x) => x.id === el.dataset.id);
          const yes = await confirmDialog({ title: 'Cancel this appointment?', text: `${a.type} on ${shortDay(a.start)} at ${time(a.start)}.`, confirm: 'Cancel appointment', danger: true });
          if (!yes) return;
          toast('Appointment cancelled', { undo: setApptStatus(a.id, 'cancelled') });
        },
        'pf-copy': () => {
          const p = patient(id);
          navigator.clipboard?.writeText(p.phone).then(
            () => toast('Number copied'),
            () => toast('Could not copy the number', { tone: 'warn' }),
          );
        },
        'pf-tl': (el) => {
          tl = el.dataset.f;
          tlLimit = 25;
          timeline();
        },
        'pf-tl-more': () => {
          tlLimit += 25;
          timeline();
        },
        'pf-note': () => {
          const input = root.querySelector('[data-persist="pf-note"]');
          const text = input.value.trim();
          if (!text) return input.focus();
          input.value = '';
          addPatientNote(id, text);
          toast('Note added');
        },
        'pf-tags': (el) => {
          const p = patient(id);
          openPopover(
            el,
            html`<div class="menu" data-keep><div class="menu__title">Tags</div>${Object.entries(TAGS).map(
              ([k, d]) => html`<label class="menu__check"><input type="checkbox" class="checkbox" value="${k}" data-change="pf-tag" ${p.tags.includes(k) ? 'checked' : ''} /> ${pill(d.label, d.tone)}</label>`,
            )}</div>`,
            { width: 220 },
          );
        },
        'pf-more': (el) => {
          const p = patient(id);
          openPopover(
            el,
            html`<div class="menu">
              <button type="button" class="menu__item" data-action="pf-template">${icon('template', 16)} Send a template</button>
              <button type="button" class="menu__item" data-action="pf-edit">${icon('edit', 16)} Edit details</button>
              <button type="button" class="menu__item" data-action="pf-copy">${icon('copy', 16)} Copy phone number</button>
              <div class="menu__sep"></div>
              <a class="menu__item" href="https://wa.me/${phoneDigits(p.phone)}" target="_blank" rel="noopener noreferrer">${icon('external', 16)} Open in WhatsApp</a>
            </div>`,
            { align: 'end', width: 230 },
          );
        },
        'pf-template': () => sendTemplateModal([id]),
        'pf-recall': () => sendTemplateModal([id], 'annual_review_due'),
        'pf-book-review': () => newAppointment({ patientId: id, type: 'Annual check-up' }),
        'pf-remind': (el) => {
          const why = sendReminderFor(el.dataset.id);
          toast(why || `Reminder sent to ${patient(id).first}`, why ? { tone: 'warn' } : {});
        },
      },
      change: {
        'pf-consent': (el) => {
          const undo = setConsent(id, el.value);
          toast(`WhatsApp consent set to ${CONSENT[el.value].label.toLowerCase()}`, { undo });
        },
        'pf-tag': (el) => setTag([id], el.value, el.checked),
      },
    });

    render();
    return {
      refresh: () => keepInputs(root, render),
      update(p) {
        id = p.id;
        asked = '';
        tl = 'all';
        tlLimit = 25;
        window.scrollTo(0, 0);
        render();
        enter(root);
      },
      unmount: off,
    };
  },
};
