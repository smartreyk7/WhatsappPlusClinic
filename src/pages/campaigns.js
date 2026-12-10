import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db, update } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, date, shortDay, pct, plural, num, DAY } from '../core/format.js';
import { audience, audienceLabel } from '../core/select.js';
import { sendBroadcast, sendBlock, templateById, uid } from '../core/ops.js';
import { pill, empty, stat, templateBody } from '../core/ui.js';
import { TEMPLATE_CATEGORY, TEMPLATE_STATUS, BROADCAST_STATUS } from '../data/defs.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/overlay.js';
import { newBroadcast, newTemplate } from '../ui/forms.js';

let tab = 'broadcasts';
let cat = 'all';
let tstatus = 'all';

const preview = (tpl) =>
  tpl
    ? html`<div class="wa-preview"><div class="wa-bubble">${templateBody(tpl.body)}</div>${
        tpl.buttons?.length ? html`<div class="wa-bubble__btns">${tpl.buttons.map((b) => html`<span>${icon('reply', 13)} ${b}</span>`)}</div>` : ''
      }</div>`
    : html`<p class="muted small">Template was deleted.</p>`;

export default {
  mount(root) {
    root.innerHTML = String(html`
      <section class="stats" data-anim data-region="stats"></section>
      <div class="row wrap" data-anim style="gap:12px">
        <div class="seg" data-region="tabs"></div>
        <span class="grow"></span>
        <div class="row wrap tight" data-region="filters"></div>
      </div>
      <div data-region="body" data-anim></div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);

    function header() {
      setHeader({
        title: 'Campaigns',
        sub: 'WhatsApp broadcasts and message templates',
        actions: html`<button type="button" class="btn" data-action="cmp-new-tpl">${icon('template', 16)} New template</button><button type="button" class="btn btn--primary" data-action="cmp-new-bc">${icon('megaphone', 16)} New broadcast</button>`,
      });
    }

    function stats() {
      const t = now();
      const sent = db().broadcasts.filter((b) => b.status === 'sent' && b.stats);
      const sum = (k) => sent.reduce((s, b) => s + (b.stats[k] || 0), 0);
      const reminders = db().appointments.filter((a) => a.reminder && t - a.reminder.sentAt < 30 * DAY).length;
      const total = sum('sent');
      setHTML(R('stats'), [
        stat({ label: 'Messages sent · 30 days', ico: 'send', tone: 'indigo', value: num(total + reminders), count: total + reminders, note: `${num(reminders)} reminders · ${num(total)} broadcast` }),
        stat({ label: 'Read rate', ico: 'eye', tone: 'sky', value: pct(total ? sum('read') / total : 0), count: total ? Math.round((sum('read') / total) * 100) : 0, suffix: '%', note: 'Broadcasts opened by patients', meter: total ? sum('read') / total : 0 }),
        stat({ label: 'Reply rate', ico: 'reply', tone: 'violet', value: pct(total ? sum('replied') / total : 0), count: total ? Math.round((sum('replied') / total) * 100) : 0, suffix: '%', note: 'Patients who wrote back', meter: total ? sum('replied') / total : 0 }),
        stat({ label: 'Bookings from broadcasts', ico: 'calendarPlus', tone: 'green', value: sum('booked'), count: sum('booked'), note: `From ${plural(sent.length, 'broadcast')}` }),
      ]);
    }

    function controls() {
      setHTML(
        R('tabs'),
        [
          ['broadcasts', 'Broadcasts', db().broadcasts.length],
          ['templates', 'Templates', db().templates.length],
        ].map(([k, l, n]) => html`<button type="button" class="seg__btn ${tab === k ? 'is-active' : ''}" data-action="cmp-tab" data-v="${k}">${l}<span class="seg__count">${n}</span></button>`),
      );
      setHTML(
        R('filters'),
        tab === 'templates'
          ? html`<div class="seg seg--sm">${[['all', 'All'], ...Object.entries(TEMPLATE_CATEGORY).map(([k, d]) => [k, d.label])].map(
              ([k, l]) => html`<button type="button" class="seg__btn ${cat === k ? 'is-active' : ''}" data-action="cmp-cat" data-v="${k}">${l}</button>`,
            )}</div>
            ${[['all', 'Any status'], ...Object.entries(TEMPLATE_STATUS).map(([k, d]) => [k, d.label])].map(
              ([k, l]) => html`<button type="button" class="chip chip--sm ${tstatus === k ? 'is-active' : ''}" data-action="cmp-status" data-v="${k}">${l}</button>`,
            )}`
          : '',
      );
    }

    function broadcastCard(b) {
      const tpl = templateById(b.templateId);
      const aud = audience(b.audience);
      const st = BROADCAST_STATUS[b.status];
      const when =
        b.status === 'sent'
          ? `Sent ${shortDay(b.sentAt)}, ${time(b.sentAt)}`
          : b.status === 'scheduled'
            ? `Sends ${shortDay(b.scheduledAt)}, ${time(b.scheduledAt)}`
            : b.status === 'sending'
              ? 'Sending now'
              : 'Not scheduled';
      const recipients = b.stats ? b.stats.sent : aud.ids.length;
      const canSend = tpl?.status === 'approved' && aud.ids.length > 0;
      const s = b.stats;
      const cell = (label, v) => html`<div><b class="tnum">${num(v)}</b><span>${label}${label !== 'Sent' ? ` · ${pct(s.sent ? v / s.sent : 0)}` : ''}</span></div>`;
      let actions = '';
      if (b.status === 'draft' || b.status === 'scheduled') {
        actions = html`<button type="button" class="btn btn--sm btn--wa" data-action="cmp-send" data-id="${b.id}" ${canSend ? '' : 'disabled'}>${icon('send', 14)} Send now</button>
          <button type="button" class="btn btn--sm" data-action="cmp-edit" data-id="${b.id}">${icon('edit', 14)} Edit</button>
          <span class="grow"></span>
          ${b.status === 'scheduled'
            ? html`<button type="button" class="btn btn--sm btn--ghost" data-action="cmp-unschedule" data-id="${b.id}">Cancel schedule</button>`
            : html`<button type="button" class="btn btn--sm btn--ghost btn--icon" data-action="cmp-delete" data-id="${b.id}" aria-label="Delete draft" title="Delete draft">${icon('trash', 15)}</button>`}`;
      } else if (b.status === 'sent') {
        actions = html`<span class="muted small">${s ? `${pct(s.sent ? s.booked / s.sent : 0, 1)} of recipients booked` : ''}</span><span class="grow"></span><button type="button" class="btn btn--sm" data-action="cmp-dup-bc" data-id="${b.id}">${icon('copy', 14)} Duplicate</button>`;
      } else {
        actions = html`<span class="muted small">${icon('clock', 13)} Delivering to ${plural(recipients, 'patient')}…</span>`;
      }
      return html`<article class="card bc">
        <header class="bc__head">
          <span class="card__icon ${b.status === 'sent' ? 'is-green' : ''}">${icon('megaphone', 16)}</span>
          <div class="grow"><h3 class="bc__name">${b.name}</h3><div class="bc__tpl">${tpl?.name || 'missing template'}</div></div>
          ${pill(st.label, st.tone, { dot: true })}
        </header>
        <div class="bc__meta"><span>${icon('users', 14)} ${audienceLabel(b.audience)}</span><span>${icon('clock', 14)} ${when}</span><span>${icon('send', 14)} ${plural(recipients, 'recipient')}</span></div>
        <div class="bc__body">
          ${b.status !== 'sent' && aud.excluded ? html`<div class="banner banner--amber small" style="padding:8px 10px">${icon('lock', 15)} ${aud.excluded} in this audience have no WhatsApp consent and will be skipped</div>` : ''}
          ${tpl && tpl.status !== 'approved' && b.status !== 'sent' ? html`<div class="banner banner--sky small" style="padding:8px 10px">${icon('clock', 15)} ${tpl.name} is ${TEMPLATE_STATUS[tpl.status].label.toLowerCase()}. Sending unlocks once Meta approves it.</div>` : ''}
          ${preview(tpl)}
          ${s ? html`<div class="bc__stats">${cell('Sent', s.sent)}${cell('Delivered', s.delivered)}${cell('Read', s.read)}${cell('Replied', s.replied)}${cell('Booked', s.booked)}</div>` : ''}
        </div>
        <footer class="bc__foot">${actions}</footer>
      </article>`;
    }

    function templateCard(t) {
      const c = TEMPLATE_CATEGORY[t.category];
      const st = TEMPLATE_STATUS[t.status];
      return html`<article class="card tpl">
        <header class="tpl__head"><span class="tpl__name">${t.name}</span>${pill(c.label, c.tone)}${pill(st.label, st.tone, { dot: true })}</header>
        <div class="tpl__body">
          ${preview(t)}
          ${t.status === 'rejected' && t.reason ? html`<div class="banner banner--red small" style="padding:8px 10px">${icon('alert', 15)} ${t.reason}</div>` : ''}
        </div>
        <footer class="tpl__foot">
          <span>${t.language} · updated ${date(t.updatedAt)}</span><span class="grow"></span>
          ${t.status === 'approved' && t.category !== 'authentication' ? html`<button type="button" class="btn btn--xs" data-action="cmp-use" data-id="${t.id}">${icon('megaphone', 13)} Use</button>` : ''}
          <button type="button" class="btn btn--xs btn--ghost" data-action="cmp-dup-tpl" data-id="${t.id}">Duplicate</button>
          <button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="cmp-del-tpl" data-id="${t.id}" aria-label="Delete template" title="Delete template">${icon('trash', 14)}</button>
        </footer>
      </article>`;
    }

    function body() {
      if (tab === 'broadcasts') {
        const order = { sending: 0, scheduled: 1, draft: 2, sent: 3 };
        const list = [...db().broadcasts].sort((a, b) => order[a.status] - order[b.status] || (b.sentAt || b.createdAt) - (a.sentAt || a.createdAt));
        setHTML(
          R('body'),
          list.length
            ? html`<div class="bc-grid">${list.map(broadcastCard)}</div>`
            : html`<div class="card">${empty('No broadcasts yet', 'Send an approved template to a group of patients, like everyone due a flu shot.', 'megaphone')}</div>`,
        );
        return;
      }
      const list = db().templates.filter((t) => (cat === 'all' || t.category === cat) && (tstatus === 'all' || t.status === tstatus));
      setHTML(R('body'), list.length ? html`<div class="tpl-grid">${list.map(templateCard)}</div>` : html`<div class="card">${empty('No templates match', 'Try another filter.', 'template')}</div>`);
    }

    function render() {
      header();
      stats();
      controls();
      body();
    }

    const findBc = (id) => db().broadcasts.find((b) => b.id === id);
    const off = onAll({
      click: {
        'cmp-new-tpl': () => newTemplate(),
        'cmp-new-bc': () => newBroadcast(),
        'cmp-tab': (el) => {
          tab = el.dataset.v;
          controls();
          body();
        },
        'cmp-cat': (el) => {
          cat = el.dataset.v;
          controls();
          body();
        },
        'cmp-status': (el) => {
          tstatus = el.dataset.v;
          controls();
          body();
        },
        'cmp-send': async (el) => {
          const b = findBc(el.dataset.id);
          const why = sendBlock();
          if (why) return toast(why, { tone: 'warn' });
          const n = audience(b.audience).ids.length;
          const yes = await confirmDialog({ title: `Send “${b.name}” now?`, text: `It goes to ${plural(n, 'patient')} who opted in to WhatsApp. This can't be undone.`, confirm: `Send to ${n}` });
          if (!yes) return;
          // The broadcast may have gone out (e.g. its schedule came due) while the dialog was open.
          if (!sendBroadcast(b.id)) return toast(`“${b.name}” has already been sent or can't be sent right now.`, { tone: 'warn' });
          toast(`Sending “${b.name}”…`);
        },
        'cmp-edit': (el) => newBroadcast({ editId: el.dataset.id }),
        'cmp-unschedule': (el) => {
          update((s) => Object.assign(s.broadcasts.find((b) => b.id === el.dataset.id), { status: 'draft', scheduledAt: null }));
          toast('Moved back to drafts');
        },
        'cmp-delete': async (el) => {
          const b = findBc(el.dataset.id);
          if (!(await confirmDialog({ title: 'Delete this draft?', text: `“${b.name}” will be removed.`, confirm: 'Delete', danger: true }))) return;
          update((s) => {
            s.broadcasts = s.broadcasts.filter((x) => x.id !== b.id);
          });
          toast('Draft deleted');
        },
        'cmp-dup-bc': (el) => {
          const b = findBc(el.dataset.id);
          update((s) => s.broadcasts.unshift({ id: uid('b'), name: `${b.name} (copy)`, templateId: b.templateId, audience: b.audience, status: 'draft', scheduledAt: null, createdAt: now() }));
          toast('Copied to drafts');
        },
        'cmp-use': (el) => newBroadcast({ templateId: el.dataset.id }),
        'cmp-dup-tpl': (el) => newTemplate(el.dataset.id),
        'cmp-del-tpl': async (el) => {
          const s = db();
          const t = s.templates.find((x) => x.id === el.dataset.id);
          if (s.reminders.templateId === t.id) return toast('This template is used for reminders. Pick another one in Settings first.', { tone: 'warn' });
          if (s.broadcasts.some((b) => b.templateId === t.id && b.status !== 'sent')) return toast('A draft or scheduled broadcast uses this template.', { tone: 'warn' });
          if (!(await confirmDialog({ title: `Delete ${t.name}?`, text: 'Sent messages keep their text. You can submit it again later.', confirm: 'Delete', danger: true }))) return;
          update((st) => {
            st.templates = st.templates.filter((x) => x.id !== t.id);
          });
          toast(`${t.name} deleted`);
        },
      },
    });

    render();
    return { refresh: render, unmount: off };
  },
};
