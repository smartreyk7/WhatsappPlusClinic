import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, chatTime, dayLabel, dayKey, dur, age, shortDay, phoneDigits } from '../core/format.js';
import {
  patient,
  clinician,
  fullName,
  conversation,
  lastMessage,
  lastAt,
  waitingOnUs,
  windowLeft,
  canMessage,
  nextVisit,
  lastVisit,
  staff,
  member,
  authorName,
  medianReplyMins,
  unreadTotal,
} from '../core/select.js';
import { sendMessage, sendBlock, addConvNote, markRead, patchConversation } from '../core/ops.js';
import { avatar, pill, empty, consentPill, tagPills, labelPills, ticks } from '../core/ui.js';
import { LABELS } from '../data/defs.js';
import { BRAND } from '../config.js';
import { popIn } from '../core/anim.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { openPopover } from '../ui/overlay.js';
import { newMessage, newAppointment, sendTemplateModal } from '../ui/forms.js';

let filter = 'all';
let query = '';

const FILTERS = [
  ['all', 'All'],
  ['unread', 'Unread'],
  ['mine', 'Mine'],
  ['unassigned', 'Unassigned'],
  ['resolved', 'Resolved'],
];

export default {
  fill: true,
  mount(root, params) {
    root.innerHTML = String(html`<div class="inbox" data-anim>
      <section class="inbox__list" aria-label="Conversations">
        <div class="inbox__search"><label class="search-field">${icon('search', 16)}<input class="input" type="search" placeholder="Search name, phone or message" value="${query}" data-input="inbox-search" aria-label="Search conversations" /></label></div>
        <div class="inbox__filters" data-region="filters"></div>
        <div class="inbox__items scroll-y" data-region="items"></div>
      </section>
      <section class="inbox__thread" data-region="thread" aria-label="Conversation"></section>
      <aside class="inbox__side scroll-y" data-region="side" aria-label="Patient details"></aside>
    </div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);
    const box = root.querySelector('.inbox');
    let convId = null;
    let mode = 'reply';
    let gateKey = '';
    let stick = true;
    let noAuto = false;
    let autoPicked = null;

    const current = () => (convId ? conversation(convId) : null);
    const uid = () => db().meta.userId;
    const open = () => db().conversations.filter((c) => c.status === 'open');

    function visible() {
      const q = query.trim().toLowerCase();
      const digits = q.replace(/\D/g, '');
      let list = filter === 'resolved' ? db().conversations.filter((c) => c.status === 'resolved') : open();
      if (filter === 'unread') list = list.filter((c) => c.unread);
      if (filter === 'mine') list = list.filter((c) => c.assigneeId === uid());
      if (filter === 'unassigned') list = list.filter((c) => !c.assigneeId);
      if (q) {
        list = list.filter((c) => {
          const p = patient(c.patientId);
          return fullName(p).toLowerCase().includes(q) || (digits.length >= 3 && phoneDigits(p.phone).includes(digits)) || c.messages.some((m) => m.text.toLowerCase().includes(q));
        });
      }
      return list.filter((c) => c.messages.length || c.id === convId).sort((a, b) => lastAt(b) - lastAt(a));
    }

    function header() {
      const waiting = db().conversations.filter(waitingOnUs).length;
      setHeader({
        title: 'Inbox',
        sub: `${unreadTotal()} unread · ${waiting} waiting on a reply · median first reply ${Math.round(medianReplyMins())} min`,
        actions: html`<button type="button" class="btn btn--primary" data-action="inbox-new">${icon('plus', 16)} New message</button>`,
      });
    }

    function filters() {
      const o = open();
      const counts = {
        all: o.length,
        unread: o.filter((c) => c.unread).length,
        mine: o.filter((c) => c.assigneeId === uid()).length,
        unassigned: o.filter((c) => !c.assigneeId).length,
        resolved: db().conversations.filter((c) => c.status === 'resolved').length,
      };
      setHTML(
        R('filters'),
        html`<div class="chips">${FILTERS.map(
          ([k, l]) =>
            html`<button type="button" aria-pressed="${String(filter === k)}" class="chip chip--sm ${filter === k ? 'is-active' : ''}" data-action="inbox-filter" data-f="${k}">${l}<span class="chip__count">${counts[k]}</span></button>`,
        )}</div>`,
      );
    }

    function items() {
      const t = now();
      const list = visible();
      setHTML(
        R('items'),
        list.length
          ? list.map((c) => {
              const p = patient(c.patientId);
              const last = lastMessage(c);
              const who = c.assigneeId ? member(c.assigneeId) : null;
              return html`<a class="conv ${c.id === convId ? 'is-active' : ''} ${c.unread ? 'is-unread' : ''}" href="#/inbox/${c.id}">
                ${avatar(fullName(p), '', p.id)}
                <div class="grow">
                  <div class="conv__top"><span class="conv__name ellipsis">${fullName(p)}</span><time class="conv__time">${last ? chatTime(last.at, t) : ''}</time></div>
                  <div class="conv__snippet ellipsis">${last ? `${last.dir === 'out' ? 'You: ' : last.dir === 'note' ? 'Note: ' : ''}${last.text}` : 'No messages yet'}</div>
                  <div class="conv__foot">${labelPills(c)}<span class="grow"></span>${who ? html`<span title="Assigned to ${who.name}">${avatar(who.name, 'xs', who.id)}</span>` : ''}${
                    c.unread ? html`<span class="unread">${c.unread}</span>` : ''
                  }</div>
                </div>
              </a>`;
            })
          : empty(query ? 'No matches' : filter === 'resolved' ? 'Nothing resolved yet' : 'No conversations', query ? 'Try another name or phrase.' : 'New WhatsApp messages will appear here.', 'inbox'),
      );
    }

    function buildThread() {
      const c = current();
      box.classList.toggle('has-thread', !!c);
      if (!c) {
        setHTML(R('thread'), html`<div class="inbox__empty">${empty('Pick a conversation', 'Choose a chat on the left, or start a new WhatsApp message.', 'inbox', html`<button type="button" class="btn btn--primary" style="margin-top:10px" data-action="inbox-new">${icon('plus', 16)} New message</button>`)}</div>`);
        setHTML(R('side'), '');
        return;
      }
      setHTML(R('thread'), html`<header class="thread__head" data-region="thread-head"></header><div class="thread__msgs scroll-y" data-region="msgs"></div><footer class="composer" data-region="composer"></footer>`);
      gateKey = '';
      stick = true;
    }

    function threadHead() {
      const c = current();
      const el = R('thread-head');
      if (!c || !el) return;
      const p = patient(c.patientId);
      const left = windowLeft(c);
      const windowPill = left > 0 ? pill(`Reply window · ${dur(left)} left`, 'green', { ico: 'clock' }) : pill('Reply window closed', 'amber', { ico: 'lock' });
      setHTML(
        el,
        html`<a class="btn btn--ghost btn--icon btn--sm thread__back" href="#/inbox" aria-label="Back to conversations">${icon('chevL', 18)}</a>
        ${avatar(fullName(p), '', p.id)}
        <div class="grow" style="min-width:140px">
          <a class="thread__name" href="#/patients/${p.id}">${fullName(p)}</a>
          <div class="thread__meta">${p.phone} · ${age(p.dob, now())} · ${p.language}</div>
        </div>
        <div class="thread__tools">
          <select class="select select--sm select--auto" data-change="inbox-assign" aria-label="Assign conversation">
            <option value="">Unassigned</option>${staff().map((u) => html`<option value="${u.id}" ${c.assigneeId === u.id ? 'selected' : ''}>${u.id === uid() ? `${u.name} (me)` : u.name}</option>`)}
          </select>
          <button type="button" class="btn btn--sm" data-action="inbox-labels">${icon('tag', 15)} Labels</button>
          <button type="button" class="btn btn--sm ${c.status === 'open' ? 'btn--soft' : ''}" data-action="inbox-resolve">${icon(c.status === 'open' ? 'check' : 'refresh', 15)} ${c.status === 'open' ? 'Resolve' : 'Reopen'}</button>
          <button type="button" class="btn btn--sm btn--icon btn--ghost" data-action="inbox-more" aria-label="More">${icon('more', 18)}</button>
        </div>
        <div class="thread__pills">${windowPill}${consentPill(p)}${labelPills(c, false)}</div>`,
      );
    }

    function msgs() {
      const c = current();
      const el = R('msgs');
      if (!c || !el) return;
      const t = now();
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      const prevTop = el.scrollTop;
      let day = '';
      const out = [];
      for (const m of c.messages) {
        const k = dayKey(m.at);
        if (k !== day) {
          out.push(html`<div class="msg-day"><span>${dayLabel(m.at, t)}</span></div>`);
          day = k;
        }
        if (m.dir === 'note') {
          out.push(html`<div class="msg-note"><div class="msg-note__head">${icon('lock', 13)} Internal note · ${authorName(m.authorId)}<span class="grow"></span><span class="msg-note__time">${time(m.at)}</span></div><div class="msg-note__text">${m.text}</div></div>`);
          continue;
        }
        out.push(html`<div class="msg msg--${m.dir}"><div class="msg__bubble">
          ${m.template ? html`<div class="msg__tag">${icon('template', 12)} ${m.template}</div>` : m.auto ? html`<div class="msg__tag">${icon('zap', 12)} Automatic reply</div>` : ''}
          <div class="msg__text">${m.text}</div>
          ${m.buttons?.length ? html`<div class="msg__btns">${m.buttons.map((b) => html`<span>${icon('reply', 12)} ${b}</span>`)}</div>` : ''}
          <div class="msg__meta">${m.dir === 'out' && m.authorId ? `${authorName(m.authorId).split(' ')[0]} · ` : ''}${time(m.at)}${m.dir === 'out' ? ticks(m.status) : ''}</div>
        </div></div>`);
      }
      setHTML(el, out.length ? out : html`<div class="inbox__empty">${empty('No messages yet', 'Send an approved template to start the conversation.', 'wa')}</div>`);
      if (stick || atBottom) el.scrollTop = el.scrollHeight;
      else el.scrollTop = prevTop;
      stick = false;
    }

    function composer(force = false) {
      const c = current();
      const el = R('composer');
      if (!c || !el) return;
      const p = patient(c.patientId);
      const gate = canMessage(p, c);
      const key = `${mode}|${gate.ok}|${gate.reason}|${c.id}`;
      if (!force && key === gateKey) return;
      gateKey = key;
      const typed = el.querySelector('.composer__input')?.value || '';
      const locked = mode === 'reply' && !gate.ok;
      el.classList.toggle('is-note', mode === 'note');
      setHTML(
        el,
        html`<div class="composer__row">
          <div class="seg seg--sm">
            <button type="button" class="seg__btn ${mode === 'reply' ? 'is-active' : ''}" data-action="composer-mode" data-mode="reply">${icon('reply', 14)} Reply</button>
            <button type="button" class="seg__btn ${mode === 'note' ? 'is-active' : ''}" data-action="composer-mode" data-mode="note">${icon('lock', 14)} Internal note</button>
          </div>
          <span class="grow"></span>
          <button type="button" class="btn btn--xs btn--ghost" data-action="inbox-template" ${gate.reason === 'optout' || gate.reason === 'consent' ? 'disabled' : ''}>${icon('template', 14)} Send template</button>
        </div>
        ${
          locked
            ? html`<div class="composer__lock">${icon(gate.reason === 'window' ? 'clock' : 'lock', 18)}<div class="grow">${gate.text}</div>${
                gate.reason === 'window' ? html`<button type="button" class="btn btn--wa btn--sm" data-action="inbox-template">Choose template</button>` : ''
              }</div>`
            : html`${
                mode === 'reply'
                  ? html`<div class="composer__replies">${db().savedReplies.map(
                      (r) => html`<button type="button" class="chip chip--sm" data-action="composer-insert" data-id="${r.id}" title="${r.text}">${icon('zap', 12)} ${r.title}</button>`,
                    )}</div>`
                  : ''
              }
              <div class="composer__box">
                <textarea class="composer__input" rows="1" data-persist="composer" placeholder="${mode === 'note' ? 'Write a note only your team can see…' : `Message ${p.first}…`}" data-keydown="composer-key" data-input="composer-grow" aria-label="${mode === 'note' ? 'Internal note' : 'Message'}"></textarea>
                <button type="button" class="btn btn--icon ${mode === 'note' ? 'btn--primary' : 'btn--wa'}" data-action="composer-send" aria-label="${mode === 'note' ? 'Add note' : 'Send'}">${icon(mode === 'note' ? 'note' : 'send', 17)}</button>
              </div>
              <div class="composer__hint">${mode === 'note' ? `Notes stay inside ${BRAND} and are never sent to the patient.` : 'Enter to send · Shift + Enter for a new line'}</div>`
        }`,
      );
      const input = el.querySelector('.composer__input');
      if (input && typed) {
        input.value = typed;
        grow(input);
      }
    }

    function side() {
      const c = current();
      if (!c) return;
      const p = patient(c.patientId);
      const t = now();
      const nv = nextVisit(p.id);
      const lv = lastVisit(p.id);
      const hide = db().privacy.hideClinical;
      const notes = [...p.notes].sort((a, b) => b.at - a.at).slice(0, 2);
      setHTML(
        R('side'),
        html`<div class="side-id">${avatar(fullName(p), 'xl', p.id)}<div class="side-id__name">${fullName(p)}</div>
          <div class="muted small">${age(p.dob, t)} · ${p.sex === 'F' ? 'Female' : p.sex === 'M' ? 'Male' : 'Other'} · ${p.language}</div>
          <div class="row wrap tight" style="justify-content:center">${tagPills(p, true)}</div></div>
        <section>
          <h3 class="side-sec__title">Next appointment</h3>
          ${nv
            ? html`<div class="mini-appt"><div class="mini-appt__when">${shortDay(nv.start)} · ${time(nv.start)}</div><div class="mini-appt__what">${nv.type} with ${clinician(nv.clinicianId).short}</div></div>`
            : html`<p class="muted small">Nothing booked.</p>`}
          <button type="button" class="btn btn--sm btn--block" style="margin-top:8px" data-action="inbox-book">${icon('calendarPlus', 15)} Book appointment</button>
        </section>
        <section>
          <h3 class="side-sec__title">Last visit</h3>
          ${lv ? html`<p class="small strong">${shortDay(lv.start)} · ${lv.type}</p><p class="muted small">${clinician(lv.clinicianId).name}</p>` : html`<p class="muted small">No visits yet.</p>`}
        </section>
        <section>
          <h3 class="side-sec__title">Clinical</h3>
          ${hide
            ? html`<p class="muted small">${icon('lock', 13)} Hidden in the inbox by your privacy settings.</p>`
            : html`${p.allergies.length ? html`<div class="banner banner--red" style="padding:8px 10px">${icon('alert', 15)} ${p.allergies.join(', ')}</div>` : html`<p class="muted small">No known allergies.</p>`}${
                p.conditions.length ? html`<p class="small" style="margin-top:8px">${p.conditions.join(' · ')}</p>` : ''
              }`}
        </section>
        <section>
          <h3 class="side-sec__title">Patient notes</h3>
          ${notes.length
            ? notes.map((n) => html`<div class="note-mini">${n.text}<div class="note-mini__by">${authorName(n.authorId)} · ${shortDay(n.at)}</div></div>`)
            : html`<p class="muted small">No notes.</p>`}
        </section>
        <a class="btn btn--sm btn--block" href="#/patients/${p.id}">${icon('user', 15)} Open full profile</a>`,
      );
    }

    function renderAll() {
      header();
      filters();
      items();
      threadHead();
      msgs();
      composer();
      side();
    }

    function select(id) {
      if (!id && !noAuto) {
        const first = visible()[0];
        if (first && window.innerWidth > 760) {
          autoPicked = first.id;
          location.replace(`#/inbox/${first.id}`);
          return;
        }
      }
      noAuto = false;
      convId = id && conversation(id) ? id : null;
      mode = 'reply';
      buildThread();
      const c = current();
      // A chat opened automatically stays unread until someone actually opens or answers it.
      if (c?.unread && c.id !== autoPicked) markRead(c.id);
      autoPicked = null;
      renderAll();
      if (c) popIn(R('msgs'), { y: 6 });
    }

    function grow(el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    }

    function send() {
      const c = current();
      const input = root.querySelector('.composer__input');
      const text = input?.value.trim();
      if (!c || !text) return;
      if (mode !== 'note') {
        const why = sendBlock();
        if (why) return toast(why, { tone: 'warn' }); // keep what was typed
      }
      if (c.unread) markRead(c.id);
      if (mode === 'note') addConvNote(c.id, text);
      else sendMessage(c.id, { text });
      input.value = '';
      grow(input);
      stick = true;
      input.focus();
    }

    const off = onAll({
      click: {
        'inbox-new': () => newMessage(),
        'inbox-filter': (el) => {
          filter = el.dataset.f;
          filters();
          items();
        },
        'inbox-resolve': () => {
          const c = current();
          const resolving = c.status === 'open';
          const undo = patchConversation(c.id, { status: resolving ? 'resolved' : 'open', unread: 0 });
          toast(resolving ? 'Conversation resolved' : 'Conversation reopened', { undo });
        },
        'inbox-labels': (el) => {
          const c = current();
          openPopover(
            el,
            html`<div class="menu" data-keep><div class="menu__title">Labels</div>${Object.entries(LABELS).map(
              ([k, d]) => html`<label class="menu__check"><input type="checkbox" class="checkbox" value="${k}" data-change="inbox-label" ${c.labels.includes(k) ? 'checked' : ''} /> ${pill(d.label, d.tone)}</label>`,
            )}</div>`,
            { align: 'end', width: 220 },
          );
        },
        'inbox-more': (el) => {
          const c = current();
          openPopover(
            el,
            html`<div class="menu">
              <a class="menu__item" href="#/patients/${c.patientId}">${icon('user', 16)} Open patient profile</a>
              <button type="button" class="menu__item" data-action="inbox-book">${icon('calendarPlus', 16)} Book appointment</button>
              <button type="button" class="menu__item" data-action="inbox-template">${icon('template', 16)} Send a template</button>
              <div class="menu__sep"></div>
              <button type="button" class="menu__item" data-action="inbox-unread">${icon('eye', 16)} Mark as unread</button>
            </div>`,
            { align: 'end', width: 230 },
          );
        },
        'inbox-unread': () => {
          const c = current();
          patchConversation(c.id, { unread: Math.max(1, c.unread) });
          noAuto = true;
          location.hash = '#/inbox';
        },
        'inbox-book': () => newAppointment({ patientId: current()?.patientId }),
        'inbox-template': () => sendTemplateModal([current().patientId]),
        'composer-mode': (el) => {
          mode = el.dataset.mode;
          composer(true);
          root.querySelector('.composer__input')?.focus();
        },
        'composer-insert': (el) => {
          const r = db().savedReplies.find((x) => x.id === el.dataset.id);
          const input = root.querySelector('.composer__input');
          if (!r || !input) return;
          input.value = input.value.trim() ? `${input.value.trim()}\n${r.text}` : r.text;
          grow(input);
          input.focus();
        },
        'composer-send': () => send(),
      },
      input: {
        'inbox-search': (el) => {
          query = el.value;
          items();
        },
        'composer-grow': (el) => grow(el),
      },
      change: {
        'inbox-assign': (el) => {
          const c = current();
          const undo = patchConversation(c.id, { assigneeId: el.value || null });
          toast(el.value ? `Assigned to ${member(el.value).name}` : 'Conversation unassigned', { undo });
        },
        'inbox-label': (el) => {
          const c = current();
          const labels = el.checked ? [...new Set([...c.labels, el.value])] : c.labels.filter((l) => l !== el.value);
          patchConversation(c.id, { labels });
        },
      },
      keydown: {
        'composer-key': (el, e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            send();
          }
        },
      },
    });

    select(params.id);
    return {
      update: (p) => select(p.id),
      refresh: () => {
        if (convId && !conversation(convId)) convId = null;
        renderAll();
      },
      unmount: off,
    };
  },
};
