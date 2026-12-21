// Sidebar, topbar and global menus.
import { html, setHTML, on } from '../core/dom.js';
import { icon, logo } from '../core/icons.js';
import { db, update, subscribe } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, rel } from '../core/format.js';
import { unreadTotal, me, staff, patient, hoursFor, apptsOn } from '../core/select.js';
import { switchUser } from '../core/ops.js';
import { toggleTheme, isDark } from '../core/prefs.js';
import { avatar } from '../core/ui.js';
import { BRAND, LIVE } from '../config.js';
import { signOut } from '../core/api.js';
import { openPopover } from './overlay.js';
import { openPalette } from './palette.js';
import { toast } from './toast.js';
import { newAppointment, newPatient, newMessage, newBroadcast, newTemplate } from './forms.js';

const NAV = [
  ['/today', 'Today', 'today'],
  ['/inbox', 'Inbox', 'inbox'],
  ['/patients', 'Patients', 'users'],
  ['/schedule', 'Schedule', 'calendar'],
  ['/campaigns', 'Campaigns', 'megaphone'],
  ['/reports', 'Reports', 'chart'],
  ['/settings', 'Settings', 'sliders'],
];
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
let els = null;

export function renderShell(root) {
  root.innerHTML = String(html`
    <button type="button" class="skip-link" data-action="skip-main">Skip to content</button>
    <div class="app" id="app-shell">
      <aside class="sidebar" aria-label="Main navigation">
        <a class="brand" href="#/today" aria-label="${BRAND}, today">${logo(40)}<span class="brand__text"><span class="brand__name">${BRAND}</span><span class="brand__sub" data-slot="clinic"></span></span></a>
        <nav class="nav" aria-label="Main">
          <span class="nav__ind" aria-hidden="true"></span>
          ${NAV.map(
            ([path, label, ico]) => html`<a class="nav__item" href="#${path}" data-nav="${path}">${icon(ico, 19)}<span class="nav__label">${label}</span>${
              path === '/inbox'
                ? html`<span class="nav__badge" data-slot="unread" hidden></span>`
                : path === '/today'
                  ? html`<span class="nav__badge nav__badge--now" data-slot="waiting" hidden></span>`
                  : ''
            }</a>`,
          )}
        </nav>
        <div class="side-foot">
          <a class="wa-status" href="#/settings/whatsapp" data-slot="wa"></a>
          <button type="button" class="me" data-slot="me" data-action="me-menu" aria-haspopup="menu"></button>
        </div>
      </aside>
      <div class="scrim" data-action="nav-close"></div>
      <div class="main">
        <header class="topbar">
          <button type="button" class="btn btn--ghost btn--icon topbar__menu" data-action="nav-open" aria-label="Open menu">${icon('menu', 20)}</button>
          <button type="button" class="top-search" data-action="open-palette" aria-label="Search" title="Search (${isMac ? '⌘ K' : 'Ctrl K'})">${icon('search', 16)}<span class="top-search__text">Search patients, chats, pages</span><span class="kbd">${isMac ? '⌘ K' : 'Ctrl K'}</span></button>
          <a class="dayline" href="#/schedule" data-slot="dayline" hidden>
            <span class="dayline__end" data-slot="day-open"></span>
            <span class="dayline__body">
              <span class="dayline__track"><span class="dayline__fill"></span></span>
              <span class="dayline__ticks" data-slot="day-ticks"></span>
              <span class="dayline__now"><span class="dayline__time" data-slot="day-now"></span></span>
            </span>
            <span class="dayline__end" data-slot="day-close"></span>
            <span class="dayline__wait" data-slot="day-wait" hidden></span>
          </a>
          <span class="clock" data-slot="clockbox" title="${LIVE ? 'Clinic time' : 'Demo clock: the day starts at 10:30 and runs in real time'}"><span class="clock__dot"></span><span data-slot="clock"></span>${LIVE ? '' : html`<span class="clock__tag">Demo</span>`}</span>
          <div class="topbar__global">
            <button type="button" class="btn btn--ghost btn--icon" data-action="theme-toggle" aria-label="Toggle dark mode" title="Toggle dark mode" data-slot="theme"></button>
            <button type="button" class="btn btn--ghost btn--icon" data-action="open-notifs" aria-label="Notifications" title="Notifications" data-slot="bell">${icon('bell', 19)}</button>
            <button type="button" class="btn btn--primary" data-action="new-menu" aria-label="Create new">${icon('plus', 16)}<span class="topbar__new">New</span></button>
          </div>
        </header>
        <main id="main-content" class="main-area" tabindex="-1">
          <header class="page-head" data-slot="head">
            <div class="page-head__text"><h1 class="page-head__title" data-slot="title"></h1><p class="page-head__sub" data-slot="sub"></p></div>
            <div class="page-head__actions" data-slot="actions"></div>
          </header>
          <div class="content" data-slot="outlet"></div>
          <div class="sr-only" aria-live="polite" data-slot="announce"></div>
        </main>
      </div>
    </div>`);

  const slot = (name) => root.querySelector(`[data-slot="${name}"]`);
  els = {
    root,
    shell: root.querySelector('#app-shell'),
    topbar: root.querySelector('.topbar'),
    head: slot('head'),
    title: slot('title'),
    waiting: slot('waiting'),
    clockbox: slot('clockbox'),
    sub: slot('sub'),
    actions: slot('actions'),
    unread: slot('unread'),
    clinic: slot('clinic'),
    wa: slot('wa'),
    me: slot('me'),
    announce: slot('announce'),
    clock: slot('clock'),
    theme: slot('theme'),
    bell: slot('bell'),
    day: slot('dayline'),
    dayOpen: slot('day-open'),
    dayClose: slot('day-close'),
    dayTicks: slot('day-ticks'),
    dayNow: slot('day-now'),
    dayWait: slot('day-wait'),
  };

  on({
    'open-palette': () => openPalette(),
    'new-menu': (el) => openNewMenu(el),
    'me-menu': (el) => openMeMenu(el),
    'theme-toggle': () => toggleTheme(),
    'open-notifs': (el) => openNotifications(el),
    'nav-open': () => els.shell.classList.add('is-nav-open'),
    'nav-close': () => els.shell.classList.remove('is-nav-open'),
    'skip-main': () => document.getElementById('main-content').focus(),
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openPalette();
    }
  });
  window.addEventListener('scroll', () => els.topbar.classList.toggle('is-scrolled', window.scrollY > 4), { passive: true });
  window.addEventListener('hashchange', () => els.shell.classList.remove('is-nav-open'));
  window.addEventListener('resize', () => placeIndicator(els.root.querySelector('.nav__item.is-active')), { passive: true });
  window.addEventListener('wpp:prefs', paintTheme);
  subscribe(paint);
  // Screen readers hear each new patient message (sent by receiveMessage in ops.js).
  window.addEventListener('wpp:inbound', (e) => {
    const p = patient(e.detail.patientId);
    els.announce.textContent = `New WhatsApp message from ${p.first} ${p.last}. ${unreadTotal()} unread.`;
  });
  paint();
  paintTheme();
  tick();
  setInterval(tick, 15000);
  drawDayline();
  return slot('outlet');
}

// ---- The day line ---------------------------------------------------------------
const compact = (t) => {
  const d = new Date(t);
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
};
let dayKey = '';
let dayReady = false;

/** First load: start the marker at opening time, then let it travel to the current time. */
function drawDayline() {
  dayReady = true;
  els.day.style.setProperty('--p', '0');
  requestAnimationFrame(() => requestAnimationFrame(paintDayline));
}

function paintDayline() {
  const t = now();
  const h = hoursFor(t);
  const waiting = apptsOn(t).filter((a) => a.status === 'arrived').length;
  els.waiting.hidden = !waiting;
  els.waiting.textContent = waiting;
  els.waiting.title = `${waiting} in the waiting room`;
  els.day.hidden = !h;
  els.topbar.classList.toggle('has-day', !!h);
  if (!h) return; // Closed today: no line to draw; the clock stands in.
  els.day.classList.toggle('is-closed', t < h.open || t > h.close);
  const key = `${h.open}-${h.close}`;
  if (key !== dayKey) {
    dayKey = key;
    els.dayOpen.textContent = compact(h.open);
    els.dayClose.textContent = compact(h.close);
    const ticks = [];
    for (let at = Math.ceil(h.open / 3_600_000) * 3_600_000; at < h.close; at += 3_600_000) {
      if (at > h.open) ticks.push(`<i class="dayline__tick" style="left:${(((at - h.open) / (h.close - h.open)) * 100).toFixed(2)}%"></i>`);
    }
    els.dayTicks.innerHTML = ticks.join('');
  }
  const p = Math.min(1, Math.max(0, (t - h.open) / (h.close - h.open)));
  els.day.style.setProperty('--p', p.toFixed(4));
  els.dayNow.textContent = compact(t);
  els.dayWait.hidden = !waiting;
  if (waiting) setHTML(els.dayWait, html`<b>${waiting}</b> waiting`);
  els.day.setAttribute(
    'aria-label',
    `Clinic day: open ${time(h.open)} to ${time(h.close)}, now ${time(t)}${waiting ? `, ${waiting} waiting` : ''}. Open schedule.`,
  );
}

export function setHeader({ title = '', sub = '', actions = '' } = {}) {
  if (!els) return;
  els.head.hidden = !title;
  els.title.textContent = title;
  setHTML(els.sub, sub);
  setHTML(els.actions, actions);
  document.title = title ? `${title} · ${BRAND}` : BRAND;
}

export function markNav(path) {
  if (!els) return;
  const top = `/${path.split('/')[1] || ''}`;
  let hit = null;
  els.root.querySelectorAll('[data-nav]').forEach((a) => {
    const active = a.dataset.nav === top;
    a.classList.toggle('is-active', active);
    if (active) {
      a.setAttribute('aria-current', 'page');
      hit = a;
    } else a.removeAttribute('aria-current');
  });
  placeIndicator(hit);
}

/** One marker slides between nav rows, so a page change shows where you went. */
function placeIndicator(a) {
  const ind = els.root.querySelector('.nav__ind');
  if (!ind) return;
  ind.classList.toggle('is-on', !!a);
  if (!a) return;
  const first = !ind.dataset.placed;
  if (first) ind.style.transition = 'none';
  ind.style.transform = `translateY(${a.offsetTop}px)`;
  ind.style.height = `${a.offsetHeight}px`;
  if (first) {
    ind.dataset.placed = '1';
    void ind.offsetWidth;
    ind.style.transition = '';
  }
}

function paint() {
  const s = db();
  const n = unreadTotal();
  els.unread.hidden = !n;
  els.unread.textContent = n;
  els.clinic.textContent = s.clinic.name;
  const wa = s.whatsapp;
  els.wa.classList.toggle('is-off', !wa.connected);
  const waText = wa.connected ? `WhatsApp connected · ${wa.number} · quality ${wa.quality}` : 'WhatsApp disconnected. Connect a number in Settings.';
  els.wa.title = waText;
  els.wa.setAttribute('aria-label', waText);
  setHTML(
    els.wa,
    html`${icon('wa', 20)}<span class="wa-status__dot"></span><span class="wa-status__text"><span class="wa-status__title">${wa.connected ? 'WhatsApp connected' : 'WhatsApp disconnected'}</span><span class="wa-status__sub ellipsis">${
      wa.connected ? `${wa.number} · quality ${wa.quality}` : 'Connect a number in Settings'
    }</span></span>`,
  );
  const u = me();
  els.me.title = `${u.name} · ${u.role}`;
  setHTML(els.me, html`${avatar(u.name, 'sm', u.id)}<div class="me__text"><div class="me__name ellipsis">${u.name}</div><div class="me__role ellipsis">${u.role}</div></div>`);
  els.bell.classList.toggle('has-dot', s.notifications.some((x) => !x.read));
  if (dayReady) paintDayline();
}

function paintTheme() {
  setHTML(els.theme, icon(isDark() ? 'sun' : 'moon', 19));
}

function tick() {
  els.clock.textContent = time(now());
  if (dayReady) paintDayline();
}

function openNewMenu(anchor) {
  openPopover(
    anchor,
    html`<div class="menu">
      <button type="button" class="menu__item" data-action="nm-appt">${icon('calendarPlus', 16)} New appointment</button>
      <button type="button" class="menu__item" data-action="nm-patient">${icon('userPlus', 16)} New patient</button>
      <button type="button" class="menu__item" data-action="nm-message">${icon('inbox', 16)} New WhatsApp message</button>
      <div class="menu__sep"></div>
      <button type="button" class="menu__item" data-action="nm-broadcast">${icon('megaphone', 16)} New broadcast</button>
      <button type="button" class="menu__item" data-action="nm-template">${icon('template', 16)} New template</button>
    </div>`,
    {
      width: 240,
      handlers: {
        click: {
          'nm-appt': () => newAppointment(),
          'nm-patient': () => newPatient(),
          'nm-message': () => newMessage(),
          'nm-broadcast': () => newBroadcast(),
          'nm-template': () => newTemplate(),
        },
      },
    },
  );
}

// Live: who is signed in, and Sign out. Demo: switch staff to see what each may do.
function openMeMenu(anchor) {
  const cur = me();
  if (LIVE) {
    return openPopover(
      anchor,
      html`<div class="menu" role="menu">
        <div class="menu__title">${cur.name}<span class="me__role"> · ${cur.access}</span></div>
        <button type="button" class="menu__item" role="menuitem" data-action="me-signout">${icon('door', 15)}<span class="grow">Sign out</span></button>
      </div>`,
      {
        width: 260,
        handlers: {
          click: {
            'me-signout': async () => {
              try {
                await signOut();
              } finally {
                location.reload();
              }
            },
          },
        },
      },
    );
  }
  openPopover(
    anchor,
    html`<div class="menu" role="menu">
      <div class="menu__title">Demo: switch user</div>
      ${staff().map(
        (u) =>
          html`<button type="button" class="menu__item" role="menuitemradio" aria-checked="${String(u.id === cur.id)}" data-action="me-switch" data-id="${u.id}">${avatar(u.name, 'sm', u.id)}<span class="grow">${u.name}<span class="me__role"> · ${u.access}</span></span>${u.id === cur.id ? icon('check', 15) : ''}</button>`,
      )}
    </div>`,
    {
      width: 260,
      handlers: {
        click: {
          'me-switch': (el) => {
            if (el.dataset.id === cur.id) return;
            switchUser(el.dataset.id);
            toast(`You're now ${me().name} (${me().access})`);
          },
        },
      },
    },
  );
}

function openNotifications(anchor) {
  const render = () => {
    const list = db().notifications.slice(0, 12);
    return html`<div class="menu" data-keep>
      <div class="popover__head"><span class="menu__title" style="padding:0">Notifications</span><span class="grow"></span><button type="button" class="link small" data-action="nf-read-all">Mark all read</button></div>
      ${list.length
        ? list.map(
            (n) => html`<button type="button" class="notif ${n.read ? '' : 'is-unread'}" data-action="nf-open" data-id="${n.id}">
              <span class="notif__ico pill--${n.tone}">${icon(n.ico, 15)}</span>
              <span class="grow"><span class="notif__text">${n.text}</span><span class="notif__time">${rel(n.at, now())}</span></span>
              ${n.read ? '' : html`<span class="notif__dot"></span>`}
            </button>`,
          )
        : html`<p class="palette__empty">You're all caught up.</p>`}
    </div>`;
  };
  const pop = openPopover(anchor, render(), {
    align: 'end',
    width: 370,
    handlers: {
      click: {
        'nf-open': (el) => {
          const n = db().notifications.find((x) => x.id === el.dataset.id);
          update((s) => {
            const x = s.notifications.find((y) => y.id === el.dataset.id);
            if (x) x.read = true;
          });
          pop?.close();
          if (n?.href) location.hash = n.href;
        },
        'nf-read-all': () => {
          update((s) => s.notifications.forEach((x) => (x.read = true)));
          if (pop) setHTML(pop.el, render());
        },
      },
    },
  });
}
