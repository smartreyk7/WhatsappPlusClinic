// Ctrl/⌘ + K search across pages, actions, patients and conversations.
import { html, setHTML } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { phoneDigits } from '../core/format.js';
import { fullName, patient, clinician } from '../core/select.js';
import { toggleTheme } from '../core/prefs.js';
import { avatar } from '../core/ui.js';
import { openModal } from './overlay.js';
import { newAppointment, newPatient, newMessage, newBroadcast, newTemplate } from './forms.js';

const PAGES = [
  ['Today', '/today', 'today'],
  ['Inbox', '/inbox', 'inbox'],
  ['Patients', '/patients', 'users'],
  ['Schedule', '/schedule', 'calendar'],
  ['Campaigns', '/campaigns', 'megaphone'],
  ['Reports', '/reports', 'chart'],
  ['Settings', '/settings', 'sliders'],
  ['WhatsApp connection', '/settings/whatsapp', 'wa'],
  ['Reminder settings', '/settings/reminders', 'clock'],
  ['Auto-replies', '/settings/auto-replies', 'zap'],
];
const ACTIONS = [
  ['New appointment', 'calendarPlus', () => newAppointment()],
  ['New patient', 'userPlus', () => newPatient()],
  ['New WhatsApp message', 'inbox', () => newMessage()],
  ['New broadcast', 'megaphone', () => newBroadcast()],
  ['New template', 'template', () => newTemplate()],
  ['Toggle dark mode', 'moon', () => toggleTheme()],
];
const go = (path) => () => {
  location.hash = path;
};

function results(q) {
  const ql = q.trim().toLowerCase();
  const digits = ql.replace(/\D/g, '');
  const has = (s) => String(s).toLowerCase().includes(ql);
  const pages = PAGES.filter(([t]) => !ql || has(t)).map(([title, path, ico]) => ({ group: 'Pages', title, hint: 'Go to page', ico, run: go(path) }));
  const actions = ACTIONS.filter(([t]) => !ql || has(t)).map(([title, ico, run]) => ({ group: 'Actions', title, ico, hint: 'Action', run }));
  if (!ql) return [...pages.slice(0, 7), ...actions];
  const people = db()
    .patients.filter((p) => has(`${p.first} ${p.last}`) || has(p.email) || (digits.length >= 3 && phoneDigits(p.phone).includes(digits)))
    .slice(0, 7)
    .map((p) => ({ group: 'Patients', title: fullName(p), sub: `${p.phone} · ${clinician(p.clinicianId)?.short}`, person: p, run: go(`/patients/${p.id}`) }));
  const chats =
    ql.length < 2
      ? []
      : db()
          .conversations.filter((c) => c.messages.some((m) => has(m.text)))
          .slice(0, 5)
          .map((c) => {
            const m = [...c.messages].reverse().find((x) => has(x.text));
            return { group: 'Conversations', title: fullName(patient(c.patientId)), sub: m.text, ico: 'inbox', run: go(`/inbox/${c.id}`) };
          });
  return [...people, ...chats, ...pages, ...actions];
}

export function openPalette() {
  if (document.querySelector('.palette')) return;
  // A centred modal is already open: opening the same dialog again from here would
  // duplicate its form ids and handlers. Drawers are fine to search over.
  if (document.querySelector('.overlay:not(.overlay--drawer):not(.overlay--palette)')) return;
  let items = [];
  let active = 0;
  const m = openModal({
    kind: 'palette',
    label: 'Search',
    body: html`<div class="palette__bar">${icon('search', 18)}<input class="palette__input" placeholder="Search patients, conversations, pages…" aria-label="Search" autocomplete="off" spellcheck="false" autofocus /><span class="kbd">Esc</span></div>
      <div class="palette__list scroll-y" role="listbox"></div>`,
  });
  const input = m.el.querySelector('.palette__input');
  const list = m.el.querySelector('.palette__list');

  const paint = () => {
    if (!items.length) {
      setHTML(list, html`<p class="palette__empty">Nothing matches “${input.value}”.</p>`);
      return;
    }
    let group = '';
    setHTML(
      list,
      items.map((it, i) => {
        const head = it.group !== group ? html`<div class="palette__group">${it.group}</div>` : '';
        group = it.group;
        return html`${head}<button type="button" class="palette__item ${i === active ? 'is-active' : ''}" data-i="${i}" role="option" aria-selected="${String(i === active)}">
          ${it.person ? avatar(fullName(it.person), 'sm', it.person.id) : icon(it.ico, 17)}
          <span class="grow"><span class="palette__title ellipsis">${it.title}</span>${it.sub ? html`<span class="palette__sub ellipsis">${it.sub}</span>` : ''}</span>
          ${it.hint ? html`<span class="palette__hint">${it.hint}</span>` : ''}
        </button>`;
      }),
    );
  };
  const refresh = () => {
    items = results(input.value);
    active = 0;
    paint();
  };
  const run = (it) => {
    if (!it) return;
    m.close();
    it.run();
  };

  input.addEventListener('input', refresh);
  input.addEventListener('keydown', (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      paint();
      list.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(items[active]);
    }
  });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (b) run(items[Number(b.dataset.i)]);
  });
  refresh();
}
