// WhatsApp inbox: conversation list, thread with composer and template sheet, patient panel.
import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, chatTime, dayLabel, dayKey, dur, age, shortDay, phoneDigits, daysBetween, plural, MIN, HOUR, DAY } from '../core/format.js';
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
  apptsFor,
  staff,
  member,
  authorName,
  medianReplyMins,
  unreadTotal,
} from '../core/select.js';
import {
  sendMessage,
  sendBlock,
  addConvNote,
  markRead,
  patchConversation,
  addPatientNote,
  fillTemplate,
  templateVars,
  sendTemplateTo,
  sendReminderFor,
} from '../core/ops.js';
import { avatar, pill, empty, consentPill, tagPills, labelPills, statusPill, ticks, bubble } from '../core/ui.js';
import { LABELS, REMINDER_STATE, TEMPLATE_CATEGORY } from '../data/defs.js';
import { BRAND } from '../config.js';
import { flipList, rise, bubbleIn } from '../core/anim.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { openPopover, closePopovers } from '../ui/overlay.js';
import { newMessage, newAppointment, sendTemplateModal, apptDrawer } from '../ui/forms.js';

let filter = 'all';
let query = '';

/** Open the inbox showing open conversations that match a search, such as a label name (used by Reports). */
export function inboxSearch(q) {
  filter = 'all';
  query = q;
  location.hash = '#/inbox';
}

const FILTERS = [
  ['all', 'All'],
  ['unread', 'Unread'],
  ['mine', 'Mine'],
  ['unassigned', 'Unassigned'],
  ['resolved', 'Resolved'],
];

/** "4m", "2h", "3d": how long someone has been waiting, compact enough for a list row. */
const waitShort = (ms) => {
  const m = Math.max(1, Math.round(ms / MIN));
  if (m < 60) return `${m}m`;
  if (m < 24 * 60) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / (24 * 60))}d`;
};
const isTyping = (el) => el instanceof Element && !!el.closest('input, textarea, select, [contenteditable="true"]');
const sendable = () => db().templates.filter((t) => t.status === 'approved' && t.category !== 'authentication');

export default {
  fill: true,
  mount(root, params) {
    root.innerHTML = String(html`<div class="ibx" data-anim>
      <section class="ibx-pane ibx-list" aria-label="Conversations">
        <div class="ibx-list__top">
          <label class="search-field">${icon('search', 16)}<input class="input" type="search" placeholder="Search name, phone or message" value="${query}" data-input="ibx-search" aria-label="Search conversations" /></label>
          <div class="tabs" role="tablist" aria-label="Filter conversations" data-region="filters"></div>
        </div>
        <div class="ibx-list__items scroll-y" data-region="items"></div>
      </section>
      <section class="ibx-pane ibx-thread" data-region="thread" aria-label="Conversation"></section>
      <aside class="ibx-pane ibx-side scroll-y" data-region="side" aria-label="Patient details"></aside>
    </div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);
    const box = root.querySelector('.ibx');

    let convId = null;
    let mode = 'reply';
    let gateKey = '';
    let stick = true;
    let seen = new Set(); // message ids already on screen, so only new ones animate
    let unreadMark = null; // { id, count } captured when a chat is opened, for the "new messages" divider
    let sheet = null; // template sheet: { q, sel }
    let lastFilter = filter;
    let lastQuery = query;
    let freshTriage = false;

    const current = () => (convId ? conversation(convId) : null);
    const uid = () => db().meta.userId;
    const openConvs = () => db().conversations.filter((c) => c.status === 'open');

    function visible() {
      const q = query.trim().toLowerCase();
      const digits = q.replace(/\D/g, '');
      let list = filter === 'resolved' ? db().conversations.filter((c) => c.status === 'resolved') : openConvs();
      if (filter === 'unread') list = list.filter((c) => c.unread);
      if (filter === 'mine') list = list.filter((c) => c.assigneeId === uid());
      if (filter === 'unassigned') list = list.filter((c) => !c.assigneeId);
      if (q) {
        list = list.filter((c) => {
          const p = patient(c.patientId);
          return (
            fullName(p).toLowerCase().includes(q) ||
            (digits.length >= 3 && phoneDigits(p.phone).includes(digits)) ||
            c.labels.some((l) => LABELS[l]?.label.toLowerCase() === q) ||
            c.messages.some((m) => m.text.toLowerCase().includes(q))
          );
        });
      }
      return list.filter((c) => c.messages.length || c.id === convId).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || lastAt(b) - lastAt(a));
    }

    // ---- Page head: the four numbers the front desk watches ----------------------------
    function header() {
      const o = openConvs();
      const waiting = o.filter(waitingOnUs).length;
      const stat = (ico, tone, n, label) => html`<div class="hstat is-${tone}"><b class="tnum">${n}</b><span>${icon(ico, 13)}${label}</span></div>`;
      setHeader({
        title: 'Inbox',
        sub: `Replies go out from ${db().whatsapp.number || 'your WhatsApp number'}. Your whole team sees the same inbox.`,
        actions: html`<div class="hstats">
            ${stat('wa', 'green', unreadTotal(), 'Unread')}
            ${stat('clock', 'now', waiting, 'Waiting on us')}
            ${stat('reply', 'sky', html`${Math.round(medianReplyMins())}<small> min</small>`, 'Median reply')}
            ${stat('inbox', 'ink', o.length, 'Open')}
          </div>
          <button type="button" class="btn btn--primary" data-action="ibx-new">${icon('plus', 16)} New message</button>`,
      });
    }

    // ---- Filter tabs with a sliding marker --------------------------------------------
    function filters() {
      const o = openConvs();
      const counts = {
        all: o.length,
        unread: o.filter((c) => c.unread).length,
        mine: o.filter((c) => c.assigneeId === uid()).length,
        unassigned: o.filter((c) => !c.assigneeId).length,
        resolved: db().conversations.filter((c) => c.status === 'resolved').length,
      };
      const el = R('filters');
      const prev = el.querySelector('.tabs__ind');
      const from = prev ? { x: prev.offsetLeft, w: prev.offsetWidth } : null;
      setHTML(
        el,
        html`<span class="tabs__ind" aria-hidden="true"></span>${FILTERS.map(
          ([k, l]) =>
            html`<button type="button" role="tab" aria-selected="${String(filter === k)}" class="tabs__btn ${filter === k ? 'is-active' : ''}" data-action="ibx-filter" data-f="${k}">${l}${
              counts[k] ? html`<span class="tabs__count ${k === 'unread' ? 'is-green' : ''}">${counts[k]}</span>` : ''
            }</button>`,
        )}`,
      );
      const ind = el.querySelector('.tabs__ind');
      const act = el.querySelector('.tabs__btn.is-active');
      if (!act) return;
      if (from) {
        ind.style.transition = 'none';
        ind.style.transform = `translateX(${from.x}px)`;
        ind.style.width = `${from.w}px`;
        void ind.offsetWidth;
        ind.style.transition = '';
      }
      ind.style.transform = `translateX(${act.offsetLeft}px)`;
      ind.style.width = `${act.offsetWidth}px`;
    }

    // ---- Conversation list ---------------------------------------------------------------
    function rowsHTML() {
      const t = now();
      const list = visible();
      if (!list.length) {
        return empty(
          query ? 'No matches' : filter === 'resolved' ? 'Nothing resolved yet' : filter === 'unread' ? 'All read' : 'No conversations here',
          query ? 'Try another name, number or phrase.' : filter === 'unread' ? 'New WhatsApp messages land at the top.' : 'Start one with New message.',
          'inbox',
        );
      }
      return list.map((c) => {
        const p = patient(c.patientId);
        const last = lastMessage(c);
        const who = c.assigneeId ? member(c.assigneeId) : null;
        const waiting = waitingOnUs(c);
        const closed = c.status === 'open' && last && windowLeft(c, t) <= 0;
        const cls = ['crow', c.id === convId && 'is-active', c.unread && 'is-unread', waiting && 'is-waiting', c.labels.includes('urgent') && 'is-urgent'].filter(Boolean).join(' ');
        return html`<a class="${cls}" href="#/inbox/${c.id}" data-conv="${c.id}" ${c.id === convId ? 'aria-current="true"' : ''}>
          <span class="crow__av">${avatar(fullName(p), '', p.id)}${c.pinned ? html`<span class="crow__pin" title="Pinned">${icon('pushpin', 10)}</span>` : ''}</span>
          <span class="crow__main">
            <span class="crow__top">
              <span class="crow__name ellipsis">${fullName(p)}</span>
              ${waiting ? html`<span class="crow__wait" title="Waiting on a reply for ${dur(t - lastAt(c))}">${icon('clock', 11)}${waitShort(t - lastAt(c))}</span>` : ''}
              <time class="crow__time">${last ? chatTime(last.at, t) : ''}</time>
            </span>
            <span class="crow__snip"><span class="ellipsis grow">${
              last ? html`${last.dir === 'out' ? html`${ticks(last.status)}<b>${last.auto ? 'Auto:' : 'You:'}</b> ` : last.dir === 'note' ? html`<b>Note:</b> ` : ''}${last.template && last.dir === 'out' ? `${last.template} template` : last.text}` : 'No messages yet'
            }</span>${c.unread ? html`<span class="unread">${c.unread}</span>` : ''}</span>
            <span class="crow__foot">${labelPills(c)}${closed ? html`<span class="crow__tpl" title="The 24-hour window is closed">${icon('lock', 11)}Template only</span>` : ''}<span class="grow"></span>${
              who
                ? html`<span class="crow__who" title="Assigned to ${who.name}">${avatar(who.name, 'xs', who.id)}</span>`
                : html`<span class="crow__who is-none" title="Unassigned">${icon('user', 11)}</span>`
            }</span>
          </span>
        </a>`;
      });
    }

    function items() {
      const el = R('items');
      const changedView = filter !== lastFilter || query !== lastQuery;
      lastFilter = filter;
      lastQuery = query;
      if (changedView) {
        setHTML(el, rowsHTML());
        el.scrollTop = 0;
        rise(el.querySelectorAll('.crow'), { y: 6, stagger: 0.018, duration: 0.3 });
      } else flipList(el, '.crow', 'conv', () => setHTML(el, rowsHTML()));
    }

    // ---- Nothing open: who is waiting longest -----------------------------------------
    function triage(animate = true) {
      const t = now();
      const waiting = openConvs()
        .filter(waitingOnUs)
        .sort((a, b) => lastAt(a) - lastAt(b));
      setHTML(
        R('thread'),
        html`<div class="triage">
          <div class="triage__head">
            <span class="triage__ico">${icon('wa', 22)}</span>
            <div><h2 class="triage__title">${waiting.length ? `${plural(waiting.length, 'patient')} waiting on a reply` : 'Nobody is waiting on a reply'}</h2>
            <p class="muted">${waiting.length ? 'Longest wait first. Open one to reply.' : 'Pick a conversation on the left, or start a new message.'}</p></div>
          </div>
          ${waiting.length
            ? html`<div class="triage__list">${waiting.map((c) => {
                const p = patient(c.patientId);
                const w = t - lastAt(c);
                const last = lastMessage(c);
                return html`<a class="tq ${w > 4 * HOUR ? 'is-long' : ''}" href="#/inbox/${c.id}">
                  ${avatar(fullName(p), 'sm', p.id)}
                  <span class="grow"><span class="tq__name">${fullName(p)}</span><span class="tq__text ellipsis">${last.text}</span></span>
                  ${c.labels.includes('urgent') ? pill('Urgent', 'red', { sm: true }) : ''}
                  <span class="tq__wait"><b>${waitShort(w)}</b><span class="tq__meter"><i style="width:${Math.min(100, (w / (8 * HOUR)) * 100).toFixed(0)}%"></i></span></span>
                  ${icon('chevR', 16)}
                </a>`;
              })}</div>`
            : html`<button type="button" class="btn btn--primary" data-action="ibx-new">${icon('plus', 16)} New message</button>`}
          <div class="triage__keys"><span><kbd>↑</kbd><kbd>↓</kbd> move through chats</span><span><kbd>/</kbd> templates in a reply</span><span><kbd>Esc</kbd> close the template sheet</span></div>
        </div>`,
      );
      if (animate) rise(R('thread').querySelectorAll('.triage__head, .tq, .triage__keys'), { stagger: 0.04 });
    }

    function sideSummary() {
      const o = openConvs();
      const closed = o.filter((c) => c.messages.length && windowLeft(c) <= 0).length;
      const unassigned = o.filter((c) => !c.assigneeId).length;
      const byLabel = Object.entries(LABELS)
        .map(([k, d]) => [d, o.filter((c) => c.labels.includes(k)).length])
        .filter(([, n]) => n);
      setHTML(
        R('side'),
        html`<section class="side-card">
          <h3 class="side-sec__title">Open conversations by label</h3>
          <div class="lbl-bars">${byLabel.map(
            ([d, n]) => html`<button type="button" class="lbl-bar" data-action="ibx-search-label" data-q="${d.label}"><span>${pill(d.label, d.tone, { sm: true })}</span><span class="lbl-bar__track"><i class="tone-${d.tone}" style="width:${((n / o.length) * 100).toFixed(0)}%"></i></span><b class="tnum">${n}</b></button>`,
          )}</div>
        </section>
        ${unassigned ? html`<button type="button" class="side-note" data-action="ibx-filter" data-f="unassigned">${icon('user', 16)}<span><b>${plural(unassigned, 'conversation')}</b> without an owner. Assign them so nothing slips.</span></button>` : ''}
        ${closed ? html`<div class="side-note is-amber">${icon('lock', 16)}<span><b>${plural(closed, 'conversation')}</b> past the 24-hour window. Reopen them with an approved template.</span></div>` : ''}
        <div class="side-note is-muted">${icon('shield', 16)}<span>Clinical details stay in ${BRAND}. Use WhatsApp for bookings, reminders and directions.</span></div>`,
      );
    }

    // ---- Thread ----------------------------------------------------------------------------
    function buildThread() {
      const c = current();
      box.classList.toggle('has-thread', !!c);
      box.classList.remove('show-side');
      sheet = null;
      if (!c) {
        freshTriage = true; // renderAll paints the triage view and the summary panel
        return;
      }
      setHTML(
        R('thread'),
        html`<header class="th" data-region="th"></header><div class="wbar" data-region="wbar"></div><div class="th-msgs scroll-y" data-region="msgs" aria-live="polite"></div><footer class="cmp" data-region="composer"></footer>`,
      );
      gateKey = '';
      stick = true;
      seen = new Set();
    }

    function threadHead() {
      const c = current();
      const el = R('th');
      if (!c || !el) return;
      const p = patient(c.patientId);
      const who = c.assigneeId ? member(c.assigneeId) : null;
      const open = c.status === 'open';
      setHTML(
        el,
        html`<a class="btn btn--ghost btn--icon btn--sm th__back" href="#/inbox" aria-label="Back to conversations">${icon('chevL', 18)}</a>
        ${avatar(fullName(p), '', p.id)}
        <div class="th__id">
          <a class="th__name ellipsis" href="#/patients/${p.id}">${fullName(p)}</a>
          <div class="th__meta ellipsis">${age(p.dob, now())} · ${p.phone} · ${p.language}</div>
        </div>
        <div class="th__tools">
          <button type="button" class="assignee ${who ? '' : 'is-none'}" data-action="ibx-assign" aria-label="Assigned to ${who ? who.name : 'nobody'}. Change">${
            who ? avatar(who.name, 'xs', who.id) : html`<span class="assignee__none">${icon('user', 12)}</span>`
          }<span class="assignee__name">${who ? (who.id === uid() ? 'You' : who.name.split(' ')[0]) : 'Assign'}</span>${icon('chevD', 14)}</button>
          <button type="button" class="btn btn--sm btn--icon btn--ghost" data-action="ibx-labels" title="Labels" aria-label="Labels">${icon('tag', 16)}</button>
          <button type="button" class="btn btn--sm ${open ? 'btn--resolve' : ''}" data-action="ibx-resolve" title="${open ? 'Resolve conversation' : 'Reopen conversation'}">${icon(open ? 'check' : 'refresh', 15)}<span class="th__label">${open ? 'Resolve' : 'Reopen'}</span></button>
          <button type="button" class="btn btn--sm btn--icon btn--ghost th__info" data-action="ibx-info" title="Patient details" aria-label="Patient details">${icon('user', 16)}</button>
          <button type="button" class="btn btn--sm btn--icon btn--ghost" data-action="ibx-more" title="More" aria-label="More actions">${icon('more', 18)}</button>
        </div>`,
      );
    }

    /** The reply window as a draining bar, in the same language as the day ribbon. */
    function windowBar() {
      const c = current();
      const el = R('wbar');
      if (!c || !el) return;
      const p = patient(c.patientId);
      const left = windowLeft(c);
      const state = !c.lastInboundAt ? 'none' : left <= 0 ? 'closed' : left < 2 * HOUR ? 'closing' : 'open';
      const label =
        state === 'none'
          ? html`${icon('template', 13)} No reply window yet · start with an approved template`
          : state === 'closed'
            ? html`${icon('lock', 13)} Reply window closed · templates only until ${p.first} writes back`
            : html`${icon('clock', 13)} Reply window <b>${left > DAY - MIN ? '24 h' : dur(left)}</b> left`;
      el.className = `wbar is-${state}`;
      setHTML(
        el,
        html`<span class="wbar__label">${label}</span>${
          state === 'open' || state === 'closing' ? html`<span class="wbar__track" aria-hidden="true"><i style="width:${((left / DAY) * 100).toFixed(1)}%"></i></span>` : html`<span class="grow"></span>`
        }<span class="wbar__pills">${p.consent === 'opted_in' ? '' : consentPill(p)}${c.pinned ? pill('Pinned', 'outline', { ico: 'pushpin', sm: true }) : ''}${labelPills(c)}</span>`,
      );
    }

    function msgs() {
      const c = current();
      const el = R('msgs');
      if (!c || !el) return;
      const t = now();
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      const prevTop = el.scrollTop;
      const first = !seen.size;

      // Where the "new messages" divider goes: before the last N inbound messages.
      let dividerAt = null;
      if (unreadMark?.id === c.id && unreadMark.count) {
        let n = unreadMark.count;
        for (let i = c.messages.length - 1; i >= 0; i--) {
          if (c.messages[i].dir === 'in' && --n === 0) {
            dividerAt = c.messages[i].id;
            break;
          }
        }
      }

      let day = '';
      let lastIn = null;
      let closedNoted = false;
      let prev = null;
      const out = [];
      const closedWhen = (at) => {
        const d = dayLabel(at, t);
        return d === 'Today' ? `at ${time(at)}` : d === 'Yesterday' ? 'yesterday' : `on ${d}`;
      };
      const windowLine = (at) =>
        html`<div class="msg-sys">${icon('lock', 12)} Reply window closed ${closedWhen(at)} · templates only until ${patient(c.patientId).first} replies</div>`;
      for (const m of c.messages) {
        if (lastIn && !closedNoted && m.dir !== 'note' && m.at > lastIn + DAY) {
          out.push(windowLine(lastIn + DAY));
          closedNoted = true;
        }
        const k = dayKey(m.at);
        if (k !== day) {
          out.push(html`<div class="msg-day"><span>${dayLabel(m.at, t)}</span></div>`);
          day = k;
          prev = null;
        }
        if (m.id === dividerAt) out.push(html`<div class="msg-new"><span>${plural(unreadMark.count, 'new message')}</span></div>`);
        if (m.dir === 'in') {
          lastIn = m.at;
          closedNoted = false;
        }
        if (m.dir === 'note') {
          out.push(html`<div class="msg-note" data-m="${m.id}"><div class="msg-note__head">${icon('lock', 12)} Internal note · ${authorName(m.authorId)}<span class="grow"></span><span class="msg-note__time">${time(m.at)}</span></div><div class="msg-note__text">${m.text}</div></div>`);
          prev = null;
          continue;
        }
        // Consecutive messages from the same side within five minutes read as one group.
        const grouped = prev && prev.dir === m.dir && m.at - prev.at < 5 * MIN && m.id !== dividerAt;
        prev = m;
        out.push(html`<div class="msg msg--${m.dir}${grouped ? ' is-grouped' : ''}" data-m="${m.id}"><div class="msg__bubble">
          ${m.template ? html`<div class="msg__tag">${icon('template', 12)} ${m.template}</div>` : m.auto ? html`<div class="msg__tag">${icon('zap', 12)} Automatic reply</div>` : ''}
          <span class="msg__text">${m.text}</span><span class="msg__meta">${m.dir === 'out' && m.authorId && m.authorId !== uid() ? `${authorName(m.authorId).split(' ')[0]} · ` : ''}${time(m.at)}${m.dir === 'out' ? ticks(m.status) : ''}</span>
          ${m.buttons?.length ? html`<div class="msg__btns">${m.buttons.map((b) => html`<span>${icon('reply', 12)} ${b}</span>`)}</div>` : ''}
        </div></div>`);
      }
      if (lastIn && !closedNoted && lastIn + DAY < t && c.messages.length) out.push(windowLine(lastIn + DAY));

      setHTML(el, out.length ? out : html`<div class="ibx-empty">${empty('No messages yet', `Send an approved template to start the conversation with ${patient(c.patientId).first}.`, 'wa')}</div>`);
      if (stick || atBottom) el.scrollTop = el.scrollHeight;
      else el.scrollTop = prevTop;
      stick = false;

      const rows = [...el.querySelectorAll('[data-m]')];
      if (first) rise(rows.slice(-8), { y: 10, stagger: 0.03 });
      else rows.filter((r) => !seen.has(r.dataset.m)).forEach((r) => bubbleIn(r, r.classList.contains('msg--out') || r.classList.contains('msg-note')));
      seen = new Set(rows.map((r) => r.dataset.m));
    }

    // ---- Composer and the template sheet -------------------------------------------------
    function composer(force = false) {
      const c = current();
      const el = R('composer');
      if (!c || !el) return;
      const p = patient(c.patientId);
      const gate = canMessage(p, c);
      const key = `${mode}|${gate.ok}|${gate.reason}|${c.id}|${!!sheet}`;
      if (!force && key === gateKey) {
        if (sheet) paintSheet();
        return;
      }
      gateKey = key;
      const typed = el.querySelector('.cmp__input')?.value || '';
      const locked = mode === 'reply' && !gate.ok;
      const noTemplates = gate.reason === 'optout' || gate.reason === 'consent';
      el.classList.toggle('is-note', mode === 'note');
      setHTML(
        el,
        html`<div class="cmp__bar">
          <div class="cmp__modes" role="tablist" aria-label="Write a">
            <button type="button" role="tab" aria-selected="${String(mode === 'reply')}" class="cmp__mode ${mode === 'reply' ? 'is-active' : ''}" data-action="cmp-mode" data-mode="reply">${icon('reply', 14)} Reply</button>
            <button type="button" role="tab" aria-selected="${String(mode === 'note')}" class="cmp__mode ${mode === 'note' ? 'is-active' : ''}" data-action="cmp-mode" data-mode="note">${icon('lock', 14)} Internal note</button>
          </div>
          ${mode === 'reply' && !locked
            ? html`<div class="cmp__replies">${db().savedReplies.map(
                (r) => html`<button type="button" class="chip chip--sm" data-action="cmp-insert" data-id="${r.id}" title="${r.text}">${icon('zap', 12)} ${r.title}</button>`,
              )}</div>`
            : html`<span class="grow"></span>`}
        </div>
        <div data-region="sheet"></div>
        ${
          locked
            ? html`<div class="cmp__lock">${icon(gate.reason === 'window' ? 'clock' : 'lock', 18)}<div class="grow">${gate.text}</div>${
                gate.reason === 'window' ? html`<button type="button" class="btn btn--wa btn--sm" data-action="ibx-sheet">${icon('template', 15)} Choose a template</button>` : ''
              }</div>`
            : html`<div class="cmp__box">
                ${mode === 'reply' ? html`<button type="button" class="cmp__tool" data-action="ibx-sheet" title="Templates (type / )" aria-label="Templates" ${noTemplates ? 'disabled' : ''}>${icon('template', 18)}</button>` : ''}
                <textarea class="cmp__input" rows="1" data-persist="composer" placeholder="${mode === 'note' ? 'Write a note only your team can see…' : `Message ${p.first}…`}" data-keydown="cmp-key" data-input="cmp-grow" aria-label="${mode === 'note' ? 'Internal note' : 'Message'}"></textarea>
                <button type="button" class="cmp__send ${mode === 'note' ? 'is-note' : ''}" data-action="cmp-send" aria-label="${mode === 'note' ? 'Add note' : 'Send'}" disabled>${icon(mode === 'note' ? 'note' : 'send', 17)}</button>
              </div>
              <div class="cmp__hint">${mode === 'note' ? `Notes stay inside ${BRAND} and are never sent to ${p.first}.` : html`<span><kbd>Enter</kbd> to send</span><span><kbd>Shift</kbd> + <kbd>Enter</kbd> new line</span><span><kbd>/</kbd> templates</span>`}</div>`
        }`,
      );
      const input = el.querySelector('.cmp__input');
      if (input && typed) {
        input.value = typed;
        grow(input);
      }
      if (sheet) paintSheet(true);
    }

    function sheetList() {
      const q = (sheet?.q || '').trim().toLowerCase();
      return sendable().filter((t) => !q || t.name.toLowerCase().includes(q) || t.body.toLowerCase().includes(q));
    }

    function paintSheet(entering = false) {
      const c = current();
      const el = R('sheet');
      if (!c || !el) return;
      if (!sheet) {
        setHTML(el, '');
        return;
      }
      const p = patient(c.patientId);
      const list = sheetList();
      if (!list.some((t) => t.id === sheet.sel)) sheet.sel = list[0]?.id || null;
      const tpl = list.find((t) => t.id === sheet.sel);
      const vars = tpl ? templateVars(tpl, p) : [];
      const needsInput = tpl ? (tpl.params || []).some((k, i) => k === 'custom' || !String(vars[i] ?? '').trim()) : false;
      const searchFocused = document.activeElement?.dataset?.input === 'ibx-tsearch';
      setHTML(
        el,
        html`<div class="tsheet" role="dialog" aria-label="Send a template">
          <div class="tsheet__head">
            <label class="search-field">${icon('search', 15)}<input class="input input--sm" type="search" placeholder="Search templates" value="${sheet.q}" data-input="ibx-tsearch" data-keydown="ibx-tkey" aria-label="Search templates" /></label>
            <button type="button" class="btn btn--ghost btn--icon btn--sm" data-action="ibx-sheet-close" aria-label="Close templates">${icon('x', 16)}</button>
          </div>
          <div class="tsheet__body">
            <div class="tsheet__list scroll-y">${
              list.length
                ? list.map(
                    (t) => html`<button type="button" class="tsheet__item ${t.id === sheet.sel ? 'is-active' : ''}" data-action="ibx-tpick" data-id="${t.id}"><span class="tsheet__name">${t.name}</span><span class="tsheet__cat">${TEMPLATE_CATEGORY[t.category]?.label || t.category} · ${t.language}</span></button>`,
                  )
                : html`<p class="muted small" style="padding:10px">No approved template matches.</p>`
            }</div>
            <div class="tsheet__preview scroll-y">${tpl ? bubble(fillTemplate(tpl, vars), tpl.buttons) : ''}</div>
          </div>
          <div class="tsheet__foot">
            <span class="muted small">${needsInput ? 'Has details to fill in first.' : 'Works outside the 24-hour window too.'}</span>
            <button type="button" class="btn btn--wa btn--sm" data-action="ibx-tsend" ${tpl ? '' : 'disabled'}>${icon(needsInput ? 'edit' : 'send', 15)} ${needsInput ? 'Fill in and send' : 'Send template'}</button>
          </div>
        </div>`,
      );
      const search = el.querySelector('[data-input="ibx-tsearch"]');
      if (entering || searchFocused) {
        search.focus();
        search.setSelectionRange(search.value.length, search.value.length);
      }
      if (entering) rise([el.querySelector('.tsheet')], { y: 14, duration: 0.3 });
      el.querySelector('.tsheet__item.is-active')?.scrollIntoView({ block: 'nearest' });
    }

    function openSheet() {
      const c = current();
      if (!c) return;
      const p = patient(c.patientId);
      const gate = canMessage(p, c);
      if (gate.reason === 'optout' || gate.reason === 'consent') return toast(gate.text, { tone: 'warn' });
      if (!sendable().length) return toast('No approved templates yet. Submit one in Campaigns first.', { tone: 'warn' });
      mode = 'reply';
      sheet = { q: '', sel: sheet?.sel || null };
      composer(true);
    }

    function closeSheet(focusInput = true) {
      if (!sheet) return;
      sheet = null;
      composer(true);
      if (focusInput) R('composer')?.querySelector('.cmp__input')?.focus();
    }

    function sendSheet() {
      const c = current();
      const tpl = sheetList().find((t) => t.id === sheet?.sel);
      if (!c || !tpl) return;
      const p = patient(c.patientId);
      const vars = templateVars(tpl, p);
      if ((tpl.params || []).some((k, i) => k === 'custom' || !String(vars[i] ?? '').trim())) {
        closeSheet(false);
        sendTemplateModal([p.id], tpl.name);
        return;
      }
      const why = sendBlock();
      if (why) return toast(why, { tone: 'warn' });
      if (c.unread) markRead(c.id);
      stick = true;
      sheet = null;
      sendTemplateTo([p.id], tpl, vars);
      toast(`${tpl.name} sent to ${p.first}`);
    }

    // ---- Patient panel ---------------------------------------------------------------------
    function side() {
      const c = current();
      if (!c) return;
      const p = patient(c.patientId);
      const t = now();
      const nv = nextVisit(p.id);
      const lv = lastVisit(p.id);
      const visits = apptsFor(p.id).filter((a) => a.status === 'done').length;
      const hide = db().privacy.hideClinical;
      const notes = [...p.notes].sort((a, b) => b.at - a.at).slice(0, 3);
      const typed = R('side').querySelector('[data-persist="side-note"]')?.value || '';
      const when = (at) => {
        const d = daysBetween(t, at);
        return d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : shortDay(at);
      };
      const rem = nv?.reminder ? REMINDER_STATE[nv.reminder.state] : null;
      const canRemind = nv && !nv.reminder && p.consent === 'opted_in' && (nv.status === 'booked' || nv.status === 'confirmed');
      setHTML(
        R('side'),
        html`<button type="button" class="btn btn--ghost btn--icon btn--sm side__close" data-action="ibx-info" aria-label="Close patient details">${icon('x', 16)}</button>
        <div class="side-id">
          ${avatar(fullName(p), 'lg', p.id)}
          <div class="side-id__text"><a class="side-id__name" href="#/patients/${p.id}">${fullName(p)}</a>
          <div class="muted small">${age(p.dob, t)} · ${p.sex === 'F' ? 'Female' : p.sex === 'M' ? 'Male' : 'Other'} · ${p.language}</div></div>
        </div>
        <div class="row wrap tight">${tagPills(p, true)}</div>
        <div class="side-consent">${consentPill(p)}${p.consent === 'opted_in' && p.consentAt ? html`<span class="muted small">since ${shortDay(p.consentAt)}${daysBetween(p.consentAt, t) > 300 ? `, ${new Date(p.consentAt).getFullYear()}` : ''}</span>` : ''}</div>

        <section>
          <h3 class="side-sec__title">Next appointment</h3>
          ${nv
            ? html`<div class="appt-card">
                <div class="appt-card__top"><b>${when(nv.start)}</b>${statusPill(nv)}</div>
                <div class="appt-card__what">${time(nv.start)} · ${nv.type}</div>
                <div class="appt-card__who">${avatar(clinician(nv.clinicianId).name, 'xs', nv.clinicianId)} ${clinician(nv.clinicianId).short} · ${clinician(nv.clinicianId).room}</div>
                <div class="appt-card__rem ${rem ? `tone-${rem.tone}` : ''}">${icon('bell', 13)} ${rem ? `Reminder ${rem.label.toLowerCase()}` : 'No reminder sent yet'}</div>
                <div class="appt-card__actions">
                  ${canRemind ? html`<button type="button" class="btn btn--wa btn--xs" data-action="ibx-remind" data-id="${nv.id}">${icon('send', 13)} Send reminder</button>` : ''}
                  <button type="button" class="btn btn--xs" data-action="ibx-resched" data-id="${nv.id}">Reschedule</button>
                  <button type="button" class="btn btn--xs btn--ghost" data-action="ibx-appt" data-id="${nv.id}">Details</button>
                </div>
              </div>`
            : html`<p class="muted small">Nothing booked.</p>`}
          <button type="button" class="btn btn--sm btn--block" style="margin-top:8px" data-action="ibx-book">${icon('calendarPlus', 15)} Book appointment</button>
        </section>

        <section>
          <h3 class="side-sec__title">Last visit</h3>
          ${lv
            ? html`<p class="small strong">${shortDay(lv.start)} · ${lv.type}</p><p class="muted small">${clinician(lv.clinicianId).name} · ${plural(visits, 'visit')} at the clinic</p>`
            : html`<p class="muted small">No visits yet.</p>`}
        </section>

        <section>
          <h3 class="side-sec__title">Clinical</h3>
          ${hide
            ? html`<p class="muted small">${icon('lock', 13)} Hidden in the inbox by your privacy settings.</p>`
            : html`<div class="row wrap tight">${p.allergies.map((a) => pill(a, 'red', { ico: 'alert', sm: true }))}${p.conditions.map((x) => pill(x, 'gray', { sm: true }))}</div>${
                !p.allergies.length && !p.conditions.length ? html`<p class="muted small">No known allergies or conditions.</p>` : ''
              }`}
        </section>

        <section>
          <h3 class="side-sec__title">Team notes</h3>
          ${notes.map((n) => html`<div class="note-mini">${n.text}<div class="note-mini__by">${authorName(n.authorId)} · ${shortDay(n.at)}</div></div>`)}
          <div class="side-addnote">
            <textarea class="textarea" rows="2" data-persist="side-note" data-input="ibx-note-input" data-keydown="ibx-note-key" placeholder="Add a note about ${p.first} for the team…" aria-label="New team note"></textarea>
            <button type="button" class="btn btn--sm" data-action="ibx-note-save" ${typed.trim() ? '' : 'disabled'}>Save note</button>
          </div>
        </section>
        <a class="side-link" href="#/patients/${p.id}">${icon('user', 15)} Open patient record ${icon('chevR', 15)}</a>`,
      );
      const ta = R('side').querySelector('[data-persist="side-note"]');
      if (ta && typed) ta.value = typed;
    }

    // ---- Rendering ---------------------------------------------------------------------------
    function renderAll() {
      header();
      filters();
      items();
      if (!current()) {
        triage(freshTriage);
        freshTriage = false;
        sideSummary();
        return;
      }
      threadHead();
      windowBar();
      msgs();
      composer();
      side();
    }

    function select(id) {
      convId = id && conversation(id) ? id : null;
      mode = 'reply';
      const c = current();
      unreadMark = c?.unread ? { id: c.id, count: c.unread } : null;
      buildThread();
      if (c?.unread) markRead(c.id); // re-render follows from the store
      renderAll();
      if (c) rise(R('side').children, { stagger: 0.03, y: 6 });
    }

    function grow(el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
      const send = el.parentElement?.querySelector('.cmp__send');
      if (send) send.disabled = !el.value.trim();
    }

    function send() {
      const c = current();
      const input = root.querySelector('.cmp__input');
      const text = input?.value.trim();
      if (!c || !text) return;
      if (mode !== 'note') {
        const why = sendBlock();
        if (why) return toast(why, { tone: 'warn' }); // keep what was typed
      }
      if (c.unread) markRead(c.id);
      unreadMark = null;
      if (mode === 'note') addConvNote(c.id, text);
      else sendMessage(c.id, { text });
      input.value = '';
      grow(input);
      stick = true;
      input.focus();
    }

    function step(dir) {
      const list = visible();
      if (!list.length) return;
      const i = list.findIndex((c) => c.id === convId);
      const next = list[i < 0 ? (dir > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + dir))];
      if (next && next.id !== convId) {
        location.hash = `#/inbox/${next.id}`;
        requestAnimationFrame(() => R('items').querySelector(`[data-conv="${next.id}"]`)?.scrollIntoView({ block: 'nearest' }));
      }
    }

    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || document.querySelector('.overlay, .popover')) return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        step(1);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        step(-1);
      } else if (e.key === '/' && current()) {
        e.preventDefault();
        openSheet();
      }
    };
    document.addEventListener('keydown', onKey);

    const off = onAll({
      click: {
        'ibx-new': () => newMessage(),
        'ibx-filter': (el) => {
          filter = el.dataset.f;
          filters();
          items();
        },
        'ibx-search-label': (el) => {
          query = el.dataset.q;
          const input = root.querySelector('[data-input="ibx-search"]');
          if (input) input.value = query;
          items();
        },
        'ibx-resolve': () => {
          const c = current();
          const resolving = c.status === 'open';
          const undo = patchConversation(c.id, { status: resolving ? 'resolved' : 'open', unread: 0 });
          toast(resolving ? `Resolved · ${fullName(patient(c.patientId))}` : 'Conversation reopened', { undo });
        },
        'ibx-assign': (el) => {
          const c = current();
          openPopover(
            el,
            html`<div class="menu"><div class="menu__title">Assign to</div>${staff().map(
              (u) => html`<button type="button" class="menu__item" data-action="ibx-assign-to" data-id="${u.id}">${avatar(u.name, 'xs', u.id)}<span class="grow">${u.name}${u.id === uid() ? ' (you)' : ''}</span>${c.assigneeId === u.id ? icon('check', 15) : ''}</button>`,
            )}${c.assigneeId ? html`<div class="menu__sep"></div><button type="button" class="menu__item" data-action="ibx-assign-to" data-id="">${icon('x', 15)} Unassign</button>` : ''}</div>`,
            { align: 'end', width: 250 },
          );
        },
        'ibx-assign-to': (el) => {
          const c = current();
          const to = el.dataset.id || null;
          if (to === c.assigneeId) return;
          const undo = patchConversation(c.id, { assigneeId: to });
          toast(to ? `Assigned to ${to === uid() ? 'you' : member(to).name}` : 'Conversation unassigned', { undo });
        },
        'ibx-labels': (el) => openLabels(el),
        'ibx-labels-from-menu': () => {
          // On phones the labels button lives in this menu; reopen the picker on the thread head.
          // Wait for the menu to close first, then anchor the picker on the same button.
          setTimeout(() => {
            const more = R('th')?.querySelector('[data-action="ibx-more"]');
            if (more) openLabels(more);
          }, 0);
        },
        'ibx-more': (el) => {
          const c = current();
          const p = patient(c.patientId);
          openPopover(
            el,
            html`<div class="menu">
              <a class="menu__item" href="#/patients/${p.id}">${icon('user', 16)} Patient record</a>
              <button type="button" class="menu__item" data-action="ibx-book">${icon('calendarPlus', 16)} Book appointment</button>
              <button type="button" class="menu__item" data-action="ibx-sheet">${icon('template', 16)} Send a template</button>
              <button type="button" class="menu__item th__more-labels" data-action="ibx-labels-from-menu">${icon('tag', 16)} Labels</button>
              <div class="menu__sep"></div>
              <button type="button" class="menu__item" data-action="ibx-pin">${icon('pushpin', 16)} ${c.pinned ? 'Unpin conversation' : 'Pin to the top'}</button>
              <button type="button" class="menu__item" data-action="ibx-unread">${icon('eye', 16)} Mark as unread</button>
              <div class="menu__sep"></div>
              <button type="button" class="menu__item" data-action="ibx-copy">${icon('copy', 16)} Copy phone number</button>
              <a class="menu__item" href="https://wa.me/${phoneDigits(p.phone)}" target="_blank" rel="noopener noreferrer">${icon('external', 16)} Open in WhatsApp</a>
            </div>`,
            { align: 'end', width: 240 },
          );
        },
        'ibx-pin': () => {
          const c = current();
          const pin = !c.pinned;
          patchConversation(c.id, { pinned: pin });
          toast(pin ? 'Pinned to the top of the inbox' : 'Unpinned');
        },
        'ibx-unread': () => {
          const c = current();
          select(null); // close it first, or it would be read again as soon as it re-renders
          patchConversation(c.id, { unread: Math.max(1, c.unread) });
          location.hash = '#/inbox';
        },
        'ibx-copy': async () => {
          const p = patient(current().patientId);
          try {
            await navigator.clipboard.writeText(p.phone);
            toast(`Copied ${p.phone}`);
          } catch {
            toast(`Couldn't copy. The number is ${p.phone}`, { tone: 'warn' });
          }
        },
        'ibx-info': () => box.classList.toggle('show-side'),
        'ibx-book': () => newAppointment({ patientId: current()?.patientId }),
        'ibx-remind': (el) => {
          const why = sendReminderFor(el.dataset.id);
          if (why) toast(why, { tone: 'warn' });
          else {
            stick = true;
            toast(`Reminder sent to ${patient(current().patientId).first}`);
          }
        },
        'ibx-resched': (el) => newAppointment({ editId: el.dataset.id }),
        'ibx-appt': (el) => apptDrawer(el.dataset.id),
        'ibx-note-save': () => saveNote(),
        'ibx-sheet': () => (sheet ? closeSheet() : openSheet()),
        'ibx-sheet-close': () => closeSheet(),
        'ibx-tpick': (el) => {
          sheet.sel = el.dataset.id;
          paintSheet();
        },
        'ibx-tsend': () => sendSheet(),
        'cmp-mode': (el) => {
          mode = el.dataset.mode;
          sheet = null;
          composer(true);
          root.querySelector('.cmp__input')?.focus();
        },
        'cmp-insert': (el) => {
          const r = db().savedReplies.find((x) => x.id === el.dataset.id);
          const input = root.querySelector('.cmp__input');
          if (!r || !input) return;
          input.value = input.value.trim() ? `${input.value.trim()}\n${r.text}` : r.text;
          grow(input);
          input.focus();
        },
        'cmp-send': () => send(),
      },
      input: {
        'ibx-search': (el) => {
          query = el.value;
          items();
        },
        'ibx-tsearch': (el) => {
          sheet.q = el.value;
          paintSheet();
        },
        'ibx-note-input': (el) => {
          const b = R('side').querySelector('[data-action="ibx-note-save"]');
          if (b) b.disabled = !el.value.trim();
        },
        'cmp-grow': (el) => {
          // "/" in an empty reply opens the template sheet.
          if (mode === 'reply' && el.value === '/') {
            el.value = '';
            grow(el);
            openSheet();
            return;
          }
          grow(el);
        },
      },
      change: {
        'ibx-label': (el) => {
          const c = current();
          const labels = el.checked ? [...new Set([...c.labels, el.value])] : c.labels.filter((l) => l !== el.value);
          patchConversation(c.id, { labels });
        },
      },
      keydown: {
        'cmp-key': (el, e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            send();
          }
        },
        'ibx-tkey': (el, e) => {
          const list = sheetList();
          const i = list.findIndex((t) => t.id === sheet.sel);
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeSheet();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const n = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
            if (n) {
              sheet.sel = n.id;
              paintSheet();
            }
          } else if (e.key === 'Enter') {
            e.preventDefault();
            sendSheet();
          }
        },
        'ibx-note-key': (el, e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            saveNote();
          }
        },
      },
    });

    function openLabels(anchor) {
      const c = current();
      if (!c) return;
      openPopover(
        anchor,
        html`<div class="menu" data-keep><div class="menu__title">Labels</div>${Object.entries(LABELS).map(
          ([k, d]) => html`<label class="menu__check"><input type="checkbox" class="checkbox" value="${k}" data-change="ibx-label" ${c.labels.includes(k) ? 'checked' : ''} /> ${pill(d.label, d.tone)}</label>`,
        )}</div>`,
        { align: 'end', width: 220 },
      );
    }

    function saveNote() {
      const c = current();
      const ta = R('side').querySelector('[data-persist="side-note"]');
      const text = ta?.value.trim();
      if (!c || !text) return;
      ta.value = '';
      addPatientNote(c.patientId, text);
      toast('Note saved to the patient record');
    }

    select(params.id);
    // Keep the wait times and the reply window honest while the page stays open.
    const timer = setInterval(() => {
      items();
      windowBar();
      if (!current()) triage(false);
    }, 60_000);

    return {
      update: (p) => select(p.id),
      refresh: () => {
        if (convId && !conversation(convId)) return select(null);
        // A message arriving in the conversation on screen is read as it lands; the
        // divider marks where the new ones start.
        const c = current();
        if (c?.unread && document.visibilityState === 'visible') {
          unreadMark = { id: c.id, count: c.unread };
          return markRead(c.id); // the store update renders again
        }
        renderAll();
      },
      unmount() {
        clearInterval(timer);
        document.removeEventListener('keydown', onKey);
        closePopovers();
        off();
      },
    };
  },
};
