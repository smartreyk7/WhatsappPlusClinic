import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, date, shortDay, age, pct, plural, phoneDigits, dayKey, DAY } from '../core/format.js';
import { patient, clinician, fullName, lastVisit, nextVisit, recallsDue } from '../core/select.js';
import { ensureConversation, setTag } from '../core/ops.js';
import { avatar, empty, stat, pill, statusPill, consentPill, tagPills } from '../core/ui.js';
import { TAGS, CONSENT } from '../data/defs.js';
import { download, toCSV } from '../core/download.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { openPopover } from '../ui/overlay.js';
import { newPatient, newAppointment, sendTemplateModal } from '../ui/forms.js';

// Each sort starts in the direction people expect: names A–Z, youngest first, latest
// visit first, soonest booking first, newest patients first. Headers flip it.
const SORTS = [
  ['name', 'Name', 1],
  ['age', 'Age', 1],
  ['last', 'Last visit', -1],
  ['next', 'Next appointment', 1],
  ['recent', 'Newest patients', -1],
];
const SORT_DIR = Object.fromEntries(SORTS.map(([k, , d]) => [k, d]));
const PAGE = 30;
let q = '';
let consent = 'all';
let clin = 'all';
let tag = 'all';
let sort = { key: 'name', dir: 1 };
let due = false; // only patients whose yearly review is overdue
let limit = PAGE;
const selected = new Set();

/** Download patients as a spreadsheet (CSV). */
export function exportPatientsCSV(list = db().patients) {
  const t = now();
  const data = [
    ['First name', 'Last name', 'Phone', 'Email', 'Date of birth', 'Sex', 'Tags', 'Usual clinician', 'Last visit', 'Next appointment', 'WhatsApp consent'],
    ...list.map((p) => [
      p.first,
      p.last,
      p.phone,
      p.email,
      dayKey(p.dob),
      p.sex,
      p.tags.map((k) => TAGS[k]?.label).join('; '),
      clinician(p.clinicianId)?.name,
      lastVisit(p.id, t) ? dayKey(lastVisit(p.id, t).start) : '',
      nextVisit(p.id, t) ? `${dayKey(nextVisit(p.id, t).start)} ${time(nextVisit(p.id, t).start)}` : '',
      CONSENT[p.consent].label,
    ]),
  ];
  download(`patients-${dayKey(t)}.csv`, toCSV(data), 'text/csv;charset=utf-8');
  toast(`Exported ${plural(list.length, 'patient')}`);
}

/** Open the patient list showing one WhatsApp consent state. */
export function patientsWithConsent(k) {
  consent = k;
  q = '';
  clin = 'all';
  tag = 'all';
  due = false;
  limit = PAGE;
  location.hash = '#/patients';
}

export default {
  mount(root) {
    root.innerHTML = String(html`
      <section class="stats" data-anim data-region="stats"></section>
      <section class="card card--flush" data-anim>
        <div class="toolbar">
          <label class="search-field">${icon('search', 16)}<input class="input" type="search" placeholder="Search name, phone or email" value="${q}" data-input="pt-search" aria-label="Search patients" /></label>
          <div data-region="consent"></div>
          <span class="grow"></span>
          <select class="select select--auto" data-change="pt-clin" aria-label="Clinician"><option value="all">All clinicians</option>${db().clinicians.map(
            (c) => html`<option value="${c.id}" ${clin === c.id ? 'selected' : ''}>${c.name}</option>`,
          )}</select>
          <select class="select select--auto" name="pt-sort" data-change="pt-sort" aria-label="Sort by">${SORTS.map(([k, l]) => html`<option value="${k}" ${sort.key === k ? 'selected' : ''}>Sort: ${l}</option>`)}</select>
        </div>
        <div class="tagbar chips" data-region="tags"></div>
        <div class="bulkbar" data-region="bulk"></div>
        <div class="table-wrap"><table class="table pt-table" data-region="table"></table></div>
        <footer class="table-foot" data-region="foot"></footer>
      </section>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);

    function rows() {
      const t = now();
      const ql = q.trim().toLowerCase();
      const digits = ql.replace(/\D/g, '');
      const dueSet = due ? new Set(recallsDue(t).map((p) => p.id)) : null;
      const list = db().patients.filter(
        (p) =>
          (consent === 'all' || p.consent === consent) &&
          (clin === 'all' || p.clinicianId === clin) &&
          (tag === 'all' || p.tags.includes(tag)) &&
          (!dueSet || dueSet.has(p.id)) &&
          (!ql || fullName(p).toLowerCase().includes(ql) || p.email.toLowerCase().includes(ql) || (digits.length >= 3 && phoneDigits(p.phone).includes(digits))),
      );
      const val = {
        name: (p) => `${p.last} ${p.first}`,
        age: (p) => -p.dob,
        last: (p) => lastVisit(p.id, t)?.start ?? null,
        next: (p) => nextVisit(p.id, t)?.start ?? null,
        recent: (p) => p.createdAt,
      }[sort.key];
      // Patients with nothing to sort by (no visit yet, nothing booked) stay at the end.
      return list
        .map((p) => [val(p), p])
        .sort(([a], [b]) => {
          if (a == null || b == null) return a == null ? (b == null ? 0 : 1) : -1;
          return (typeof a === 'string' ? a.localeCompare(b) : a - b) * sort.dir;
        })
        .map((x) => x[1]);
    }

    function header() {
      const s = db();
      const opted = s.patients.filter((p) => p.consent === 'opted_in').length;
      setHeader({
        title: 'Patients',
        sub: `${plural(s.patients.length, 'patient')} · ${pct(opted / s.patients.length)} reachable on WhatsApp`,
        actions: html`<button type="button" class="btn" data-action="pt-export">${icon('download', 16)} Export CSV</button><button type="button" class="btn btn--primary" data-action="pt-new">${icon('userPlus', 16)} New patient</button>`,
      });
    }

    function stats() {
      const s = db();
      const t = now();
      const total = s.patients.length;
      const fresh = s.patients.filter((p) => t - p.createdAt < 30 * DAY).length;
      const opted = s.patients.filter((p) => p.consent === 'opted_in').length;
      const recalls = recallsDue(t).length;
      setHTML(R('stats'), [
        stat({ label: 'Patients', ico: 'users', tone: 'indigo', value: total, count: total, note: `${s.patients.filter((p) => p.tags.includes('kids')).length} under 16` }),
        stat({ label: 'New in 30 days', ico: 'userPlus', tone: 'violet', value: fresh, count: fresh, note: 'Added to the practice' }),
        stat({ label: 'WhatsApp opt-in', ico: 'wa', tone: 'green', value: pct(opted / total), count: Math.round((opted / total) * 100), suffix: '%', note: `${s.patients.filter((p) => p.consent === 'pending').length} waiting for consent`, meter: opted / total }),
        stat({ label: 'Recalls due', ico: 'refresh', tone: 'amber', value: recalls, count: recalls, note: 'Yearly review is overdue' }),
      ]);
    }

    function controls() {
      const s = db();
      const counts = Object.fromEntries(Object.keys(CONSENT).map((k) => [k, s.patients.filter((p) => p.consent === k).length]));
      setHTML(
        R('consent'),
        html`<div class="seg seg--scroll">${[['all', 'All'], ...Object.entries(CONSENT).map(([k, d]) => [k, d.label])].map(
          ([k, l]) => html`<button type="button" class="seg__btn ${consent === k ? 'is-active' : ''}" data-action="pt-consent" data-v="${k}">${l}${k !== 'all' ? html`<span class="seg__count">${counts[k]}</span>` : ''}</button>`,
        )}</div>`,
      );
      setHTML(R('tags'), [
        html`<button type="button" class="chip ${tag === 'all' ? 'is-active' : ''}" data-action="pt-tag" data-v="all">All <span class="chip__count">${s.patients.length}</span></button>`,
        ...Object.entries(TAGS).map(
          ([k, d]) =>
            html`<button type="button" class="chip ${tag === k ? 'is-active' : ''}" data-action="pt-tag" data-v="${k}"><span class="chip__dot" style="background:var(--${d.tone === 'indigo' ? 'primary' : d.tone})"></span>${d.label} <span class="chip__count">${
              s.patients.filter((p) => p.tags.includes(k)).length
            }</span></button>`,
        ),
        html`<span class="tagbar__sep" aria-hidden="true"></span>`,
        html`<button type="button" class="chip chip--due ${due ? 'is-active' : ''}" data-action="pt-due" aria-pressed="${String(due)}" title="Yearly review more than 12 months ago">${icon('refresh', 13)} Recall due <span class="chip__count">${recallsDue().length}</span></button>`,
      ]);
    }

    function table() {
      const t = now();
      const list = rows();
      const shown = list.slice(0, limit);
      const all = shown.length > 0 && shown.every((p) => selected.has(p.id));
      const dueSet = new Set(recallsDue(t).map((p) => p.id));
      const th = (k, label) => {
        const on = sort.key === k;
        return html`<th aria-sort="${on ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-sort ${on ? 'is-on' : ''} ${on && sort.dir > 0 ? 'is-asc' : ''}" data-action="pt-sort-col" data-k="${k}">${label}<span class="th-sort__ico">${icon('chevD', 13)}</span></button></th>`;
      };
      setHTML(
        R('table'),
        html`<thead><tr>
          <th class="w-check"><input type="checkbox" class="checkbox" data-action="pt-check-all" ${all ? 'checked' : ''} aria-label="Select all shown" /></th>
          ${th('name', 'Patient')}${th('age', 'Age · sex')}<th>Tags</th><th>Clinician</th>${th('last', 'Last visit')}${th('next', 'Next appointment')}<th>WhatsApp</th><th class="w-actions"><span class="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>${
          shown.length
            ? shown.map((p) => {
                const lv = lastVisit(p.id, t);
                const nv = nextVisit(p.id, t);
                return html`<tr class="pt-row ${selected.has(p.id) ? 'is-selected' : ''}" data-action="pt-open" data-id="${p.id}">
                  <td class="w-check"><label class="cell-check" data-action="pt-noop"><input type="checkbox" class="checkbox" data-action="pt-check" data-id="${p.id}" ${selected.has(p.id) ? 'checked' : ''} aria-label="Select ${fullName(p)}" /></label></td>
                  <td class="pt-c-who"><div class="cell-patient">${avatar(fullName(p), '', p.id)}<div class="col"><a class="cell-patient__name" href="#/patients/${p.id}">${fullName(p)}</a><span class="cell-patient__sub">${p.phone}</span></div></div></td>
                  <td class="nowrap pt-c-age">${age(p.dob, t)} · ${p.sex}</td>
                  <td class="pt-c-tags"><div class="row wrap tight">${p.tags.length ? tagPills(p, true) : html`<span class="faint">—</span>`}</div></td>
                  <td class="nowrap pt-c-clin">${clinician(p.clinicianId)?.short}</td>
                  <td class="nowrap pt-c-last">${lv ? date(lv.start) : html`<span class="faint">—</span>`}</td>
                  <td class="nowrap pt-c-next">${
                    nv
                      ? html`<div class="cell-next"><div class="col"><span class="strong">${shortDay(nv.start)}</span><span class="cell-patient__sub">${time(nv.start)}</span></div>${statusPill(nv)}</div>`
                      : dueSet.has(p.id)
                        ? pill('Recall due', 'amber', { sm: true, ico: 'refresh' })
                        : html`<span class="faint">Not booked</span>`
                  }</td>
                  <td class="pt-c-wa">${consentPill(p)}</td>
                  <td class="w-actions"><div class="row-acts"><button type="button" class="btn btn--icon btn--ghost btn--sm" data-action="pt-message" data-id="${p.id}" title="Open WhatsApp chat" aria-label="Message ${p.first} on WhatsApp">${icon('wa', 17)}</button><button type="button" class="btn btn--icon btn--ghost btn--sm" data-action="pt-row-menu" data-id="${p.id}" aria-label="More for ${p.first}">${icon('more', 17)}</button></div></td>
                </tr>`;
              })
            : html`<tr><td colspan="9">${empty('No patients match', 'Try a different search or filter.', 'users', html`<button type="button" class="btn btn--sm" style="margin-top:10px" data-action="pt-clear">Clear filters</button>`)}</td></tr>`
        }</tbody>`,
      );
      setHTML(
        R('foot'),
        html`<span>Showing ${shown.length} of ${plural(list.length, 'patient')}</span>${
          list.length > limit ? html`<button type="button" class="btn btn--sm" data-action="pt-more">Show ${Math.min(PAGE, list.length - limit)} more</button>` : ''
        }`,
      );
      const bulk = R('bulk');
      bulk.classList.toggle('is-on', selected.size > 0);
      setHTML(
        bulk,
        selected.size
          ? html`<span class="bulkbar__count">${selected.size} selected</span>
            <button type="button" class="btn btn--sm btn--wa" data-action="pt-bulk-send">${icon('send', 14)} Send template</button>
            <button type="button" class="btn btn--sm" data-action="pt-bulk-tag">${icon('tag', 14)} Add tag</button>
            <button type="button" class="btn btn--sm" data-action="pt-bulk-export">${icon('download', 14)} Export</button>
            <span class="grow"></span>
            <button type="button" class="btn btn--sm btn--ghost" data-action="pt-bulk-clear">Clear selection</button>`
          : '',
      );
    }

    function render() {
      header();
      stats();
      controls();
      table();
    }
    const reset = () => {
      limit = PAGE;
      controls();
      table();
    };

    const off = onAll({
      click: {
        'pt-new': () => newPatient(),
        'pt-noop': () => {},
        'pt-export': () => exportPatientsCSV(rows()),
        'pt-consent': (el) => {
          consent = el.dataset.v;
          reset();
        },
        'pt-tag': (el) => {
          tag = el.dataset.v;
          reset();
        },
        'pt-due': () => {
          due = !due;
          reset();
        },
        'pt-clear': () => {
          q = '';
          consent = 'all';
          clin = 'all';
          tag = 'all';
          due = false;
          root.querySelector('[data-input="pt-search"]').value = '';
          root.querySelector('[data-change="pt-clin"]').value = 'all';
          reset();
        },
        'pt-sort-col': (el) => {
          const k = el.dataset.k;
          sort = sort.key === k ? { key: k, dir: -sort.dir } : { key: k, dir: SORT_DIR[k] };
          root.querySelector('[data-change="pt-sort"]').value = k;
          table();
          root.querySelector(`[data-action="pt-sort-col"][data-k="${k}"]`)?.focus();
        },
        'pt-row-menu': (el) => {
          const p = patient(el.dataset.id);
          if (!p) return;
          const dueNow = recallsDue().some((x) => x.id === p.id);
          openPopover(
            el,
            html`<div class="menu">
              <button type="button" class="menu__item" data-action="pt-m-book" data-id="${p.id}">${icon('calendarPlus', 15)} Book appointment</button>
              <button type="button" class="menu__item" data-action="pt-m-template" data-id="${p.id}">${icon('template', 15)} Send template</button>
              ${dueNow && p.consent === 'opted_in' ? html`<button type="button" class="menu__item" data-action="pt-m-recall" data-id="${p.id}">${icon('refresh', 15)} Send recall</button>` : ''}
              <a class="menu__item" href="#/patients/${p.id}">${icon('user', 15)} Open record</a>
              <div class="menu__sep"></div>
              <button type="button" class="menu__item" data-action="pt-m-copy" data-id="${p.id}">${icon('copy', 15)} Copy phone</button>
              <a class="menu__item" href="https://wa.me/${phoneDigits(p.phone)}" target="_blank" rel="noopener noreferrer">${icon('external', 15)} Open in WhatsApp</a>
            </div>`,
            {
              align: 'end',
              width: 220,
              handlers: {
                click: {
                  'pt-m-book': (b) => newAppointment({ patientId: b.dataset.id }),
                  'pt-m-template': (b) => sendTemplateModal([b.dataset.id]),
                  'pt-m-recall': (b) => sendTemplateModal([b.dataset.id], 'annual_review_due'),
                  'pt-m-copy': (b) =>
                    navigator.clipboard?.writeText(patient(b.dataset.id).phone).then(
                      () => toast('Number copied'),
                      () => toast('Could not copy the number', { tone: 'warn' }),
                    ),
                },
              },
            },
          );
        },
        'pt-more': () => {
          limit += PAGE;
          table();
        },
        'pt-open': (el) => {
          location.hash = `#/patients/${el.dataset.id}`;
        },
        'pt-check': (el) => {
          if (el.checked) selected.add(el.dataset.id);
          else selected.delete(el.dataset.id);
          table();
        },
        'pt-check-all': (el) => {
          rows()
            .slice(0, limit)
            .forEach((p) => (el.checked ? selected.add(p.id) : selected.delete(p.id)));
          table();
        },
        'pt-message': (el) => {
          location.hash = `#/inbox/${ensureConversation(el.dataset.id)}`;
        },
        'pt-bulk-send': () => sendTemplateModal([...selected]),
        'pt-bulk-export': () => exportPatientsCSV(db().patients.filter((p) => selected.has(p.id))),
        'pt-bulk-clear': () => {
          selected.clear();
          table();
        },
        'pt-bulk-tag': (el) =>
          openPopover(
            el,
            html`<div class="menu"><div class="menu__title">Add tag to ${selected.size}</div>${Object.entries(TAGS).map(
              ([k, d]) => html`<button type="button" class="menu__item" data-action="pt-add-tag" data-v="${k}">${icon('tag', 15)} ${d.label}</button>`,
            )}</div>`,
            { width: 220 },
          ),
        'pt-add-tag': (el) => {
          setTag([...selected], el.dataset.v, true);
          toast(`Tagged ${plural(selected.size, 'patient')} “${TAGS[el.dataset.v].label}”`);
        },
      },
      input: {
        'pt-search': (el) => {
          q = el.value;
          limit = PAGE;
          table();
        },
      },
      change: {
        'pt-clin': (el) => {
          clin = el.value;
          reset();
        },
        'pt-sort': (el) => {
          sort = { key: el.value, dir: SORT_DIR[el.value] };
          table();
        },
      },
    });

    render();
    return { refresh: render, unmount: off };
  },
};
