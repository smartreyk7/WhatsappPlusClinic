// Sidebar, topbar and global menus.
import { html, setHTML, on } from '../core/dom.js';
import { icon, logo } from '../core/icons.js';
import { db, update, subscribe } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, rel } from '../core/format.js';
import { unreadTotal, me } from '../core/select.js';
import { toggleTheme, isDark } from '../core/prefs.js';
import { avatar } from '../core/ui.js';
import { BRAND } from '../config.js';
import { openPopover } from './overlay.js';
import { openPalette } from './palette.js';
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
        <a class="brand" href="#/today">${logo(36)}<span><span class="brand__name">${BRAND}</span><span class="brand__sub" data-slot="clinic"></span></span></a>
        <div class="side-actions">
          <button type="button" class="side-search" data-action="open-palette">${icon('search', 15)} Search<span class="kbd">${isMac ? '⌘ K' : 'Ctrl K'}</span></button>
          <button type="button" class="btn btn--primary btn--icon" data-action="new-menu" aria-label="Create new" title="Create new">${icon('plus', 18)}</button>
        </div>
        <nav class="nav">
          <span class="nav__label">Workspace</span>
          ${NAV.map(
            ([path, label, ico]) => html`<a class="nav__item" href="#${path}" data-nav="${path}">${icon(ico, 18)}<span>${label}</span>${
              path === '/inbox' ? html`<span class="nav__badge" data-slot="unread" hidden></span>` : ''
            }</a>`,
          )}
        </nav>
        <div class="side-foot">
          <a class="wa-status" href="#/settings/whatsapp" data-slot="wa"></a>
          <div class="me" data-slot="me"></div>
        </div>
      </aside>
      <div class="scrim" data-action="nav-close"></div>
      <div class="main">
        <header class="topbar">
          <button type="button" class="btn btn--ghost btn--icon topbar__menu" data-action="nav-open" aria-label="Open menu">${icon('menu', 20)}</button>
          <div class="topbar__head"><h1 class="topbar__title" data-slot="title"></h1><p class="topbar__sub" data-slot="sub"></p></div>
          <div class="topbar__actions" data-slot="actions"></div>
          <div class="topbar__global">
            <span class="clock" title="Demo clock: the day starts at 10:30 and runs in real time"><span class="clock__dot"></span><span data-slot="clock"></span><span class="clock__tag">Demo</span></span>
            <button type="button" class="btn btn--ghost btn--icon" data-action="theme-toggle" aria-label="Toggle dark mode" title="Toggle dark mode" data-slot="theme"></button>
            <button type="button" class="btn btn--ghost btn--icon" data-action="open-notifs" aria-label="Notifications" title="Notifications" data-slot="bell">${icon('bell', 19)}</button>
          </div>
        </header>
        <main id="main-content" class="content" tabindex="-1"></main>
      </div>
    </div>`);

  const slot = (name) => root.querySelector(`[data-slot="${name}"]`);
  els = {
    root,
    shell: root.querySelector('#app-shell'),
    topbar: root.querySelector('.topbar'),
    title: slot('title'),
    sub: slot('sub'),
    actions: slot('actions'),
    unread: slot('unread'),
    clinic: slot('clinic'),
    wa: slot('wa'),
    me: slot('me'),
    clock: slot('clock'),
    theme: slot('theme'),
    bell: slot('bell'),
  };

  on({
    'open-palette': () => openPalette(),
    'new-menu': (el) => openNewMenu(el),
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
  window.addEventListener('wpp:prefs', paintTheme);
  subscribe(paint);
  paint();
  paintTheme();
  tick();
  setInterval(tick, 15000);
  return root.querySelector('#main-content');
}

export function setHeader({ title = '', sub = '', actions = '' } = {}) {
  if (!els) return;
  els.title.textContent = title;
  setHTML(els.sub, sub);
  setHTML(els.actions, actions);
  document.title = title ? `${title} · ${BRAND}` : BRAND;
}

export function markNav(path) {
  if (!els) return;
  const top = `/${path.split('/')[1] || ''}`;
  els.root.querySelectorAll('[data-nav]').forEach((a) => {
    const active = a.dataset.nav === top;
    a.classList.toggle('is-active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function paint() {
  const s = db();
  const n = unreadTotal();
  els.unread.hidden = !n;
  els.unread.textContent = n;
  els.clinic.textContent = s.clinic.name;
  const wa = s.whatsapp;
  els.wa.classList.toggle('is-off', !wa.connected);
  setHTML(
    els.wa,
    html`<span class="wa-status__dot"></span><span class="grow"><span class="wa-status__title">${wa.connected ? 'WhatsApp connected' : 'WhatsApp disconnected'}</span><span class="wa-status__sub ellipsis">${
      wa.connected ? `${wa.number} · quality ${wa.quality}` : 'Connect a number in Settings'
    }</span></span>${icon('chevR', 14)}`,
  );
  const u = me();
  setHTML(els.me, html`${avatar(u.name, 'sm', u.id)}<div class="grow"><div class="me__name ellipsis">${u.name}</div><div class="me__role ellipsis">${u.role}</div></div>`);
  els.bell.classList.toggle('has-dot', s.notifications.some((x) => !x.read));
}

function paintTheme() {
  setHTML(els.theme, icon(isDark() ? 'sun' : 'moon', 19));
}

function tick() {
  els.clock.textContent = time(now());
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
