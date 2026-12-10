// Campaigns: broadcasts (one approved template to an audience) and the message templates
// Meta reviews. Each tab has its own URL: #/campaigns and #/campaigns/templates.
import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { now } from '../core/clock.js';
import { time, date, dateY, shortDay, rel, daysBetween, pct, plural, num, MIN, HOUR } from '../core/format.js';
import { audience, audienceLabel, templateUsage, campaignTotals, patient } from '../core/select.js';
import { sendBroadcast, sendBlock, templateById, broadcastVars, broadcastIssue, duplicateBroadcast, deleteBroadcast, unscheduleBroadcast, templateInUse, deleteTemplate } from '../core/ops.js';
import { pill, empty, stat } from '../core/ui.js';
import { TEMPLATE_CATEGORY, TEMPLATE_STATUS, BROADCAST_STATUS, PARAM_LABELS } from '../data/defs.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { confirmDialog, openPopover } from '../ui/overlay.js';
import { waMessage } from '../ui/wa.js';

// Filters are kept between visits to the page.
let bfilter = 'all';
let cat = 'all';
let tstatus = 'all';
let query = '';

const B_FILTERS = [
  ['all', 'All'],
  ['scheduled', 'Scheduled'],
  ['draft', 'Drafts'],
  ['sent', 'Sent'],
];
const inFilter = (b, f) => f === 'all' || (f === 'sent' ? b.status === 'sent' || b.status === 'sending' : b.status === f);
const B_ORDER = { sending: 0, scheduled: 1, draft: 2, sent: 3 };
const FUNNEL = [
  ['sent', 'Sent'],
  ['delivered', 'Delivered'],
  ['read', 'Read'],
  ['replied', 'Replied'],
  ['booked', 'Booked'],
];
const varLabels = (tpl) => (tpl?.params || []).map((k) => PARAM_LABELS[k] || 'Text');

/** "in 40 min", "in 5 h", "in 3 days", or a date further out. */
function until(at, t) {
  const m = Math.round((at - t) / MIN);
  if (m < 60) return `in ${Math.max(1, m)} min`;
  if (at - t < 24 * HOUR) return `in ${Math.round(m / 60)} h`;
  const d = daysBetween(t, at);
  return d < 7 ? `in ${plural(d, 'day')}` : `on ${date(at)}`;
}

export default {
  mount(root, params = {}) {
    let tab = params.section === 'templates' ? 'templates' : 'broadcasts';
    if (params.section && params.section !== 'templates') location.replace('#/campaigns');

    root.innerHTML = String(html`
      <section class="stats" data-anim data-region="stats"></section>
      <div class="cmp-bar" data-anim>
        <nav class="seg cmp-tabs" aria-label="Campaigns" data-region="tabs"></nav>
        <div class="cmp-bar__filters" data-region="filters"></div>
      </div>
      <div data-region="body" data-anim></div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);

    function header() {
      setHeader({
        title: 'Campaigns',
        sub: 'WhatsApp broadcasts and message templates',
        actions: html`<a class="btn" href="#/campaigns/templates/new">${icon('template', 16)} New template</a><a class="btn btn--primary" href="#/campaigns/new">${icon('megaphone', 16)} New broadcast</a>`,
      });
    }

    function stats() {
      const k = campaignTotals(30);
      setHTML(R('stats'), [
        stat({ label: 'Messages sent', ico: 'send', tone: 'indigo', value: num(k.sent), count: k.sent, note: `Last 30 days: ${num(k.reminders)} reminders, ${num(k.broadcast)} broadcast, ${num(k.direct)} one-to-one` }),
        stat({ label: 'Read rate', ico: 'eye', tone: 'sky', value: pct(k.sent ? k.read / k.sent : 0), count: k.sent ? Math.round((k.read / k.sent) * 100) : 0, suffix: '%', note: `${num(k.read)} opened by patients`, meter: k.sent ? k.read / k.sent : 0 }),
        stat({ label: 'Reply rate', ico: 'reply', tone: 'violet', value: pct(k.sent ? k.replied / k.sent : 0), count: k.sent ? Math.round((k.replied / k.sent) * 100) : 0, suffix: '%', note: `${num(k.replied)} patients wrote back or tapped a button`, meter: k.sent ? k.replied / k.sent : 0 }),
        stat({ label: 'Bookings from broadcasts', ico: 'calendarPlus', tone: 'green', value: num(k.booked), count: k.booked, note: k.broadcasts ? `From ${plural(k.broadcasts, 'broadcast')} in 30 days` : 'No broadcasts in 30 days' }),
      ]);
    }

    function tabs() {
      setHTML(
        R('tabs'),
        [
          ['broadcasts', 'Broadcasts', '#/campaigns', db().broadcasts.length],
          ['templates', 'Templates', '#/campaigns/templates', db().templates.length],
        ].map(([k, l, href, n]) => html`<a class="seg__btn ${tab === k ? 'is-active' : ''}" href="${href}" ${tab === k ? 'aria-current="page"' : ''}>${l}<span class="seg__count">${n}</span></a>`),
      );
    }

    function filters() {
      R('filters').classList.toggle('is-full', tab === 'templates');
      if (tab === 'broadcasts') {
        const list = db().broadcasts;
        setHTML(
          R('filters'),
          html`<div class="seg seg--sm" role="group" aria-label="Show broadcasts">${B_FILTERS.map(([k, l]) => {
            const n = list.filter((b) => inFilter(b, k)).length;
            return html`<button type="button" class="seg__btn ${bfilter === k ? 'is-active' : ''}" data-action="cmp-bf" data-v="${k}" aria-pressed="${String(bfilter === k)}">${l}<span class="seg__count">${n}</span></button>`;
          })}</div>`,
        );
        return;
      }
      const all = db().templates;
      const count = (s) => (s === 'all' ? all.length : all.filter((t) => t.status === s).length);
      setHTML(
        R('filters'),
        html`<label class="search-field cmp-search">${icon('search', 15)}<input class="input input--sm" type="search" placeholder="Search templates" value="${query}" data-input="cmp-q" aria-label="Search templates" /></label>
          <div class="seg seg--sm" role="group" aria-label="Category">${[['all', 'All'], ...Object.entries(TEMPLATE_CATEGORY).map(([k, d]) => [k, d.label])].map(
            ([k, l]) => html`<button type="button" class="seg__btn ${cat === k ? 'is-active' : ''}" data-action="cmp-cat" data-v="${k}" aria-pressed="${String(cat === k)}">${l}</button>`,
          )}</div>
          <div class="seg seg--sm" role="group" aria-label="Review status">${[['all', 'Any status'], ...Object.entries(TEMPLATE_STATUS).map(([k, d]) => [k, d.label])].map(
            ([k, l]) => html`<button type="button" class="seg__btn ${tstatus === k ? 'is-active' : ''}" data-action="cmp-status" data-v="${k}" aria-pressed="${String(tstatus === k)}">${l}${k === 'all' ? '' : html`<span class="seg__count">${count(k)}</span>`}</button>`,
          )}</div>`,
      );
    }

    // ---- Broadcasts ----
    function funnel(s) {
      return html`<div class="funnel">${FUNNEL.map(([k, label]) => {
        const v = s[k] || 0;
        const share = s.sent ? v / s.sent : 0;
        return html`<div class="funnel__row ${k === 'booked' ? 'is-goal' : ''}" title="${label}: ${num(v)} of ${num(s.sent)} sent (${pct(share, 1)})"><span class="funnel__label">${label}</span><span class="funnel__bar"><i style="width:${(share * 100).toFixed(1)}%"></i></span><b class="funnel__n tnum">${num(v)}</b><span class="funnel__pct tnum">${pct(share)}</span></div>`;
      })}</div>`;
    }

    function bcCard(b) {
      const t = now();
      const tpl = templateById(b.templateId);
      const aud = audience(b.audience);
      const open = b.status === 'draft' || b.status === 'scheduled';
      const issue = open ? broadcastIssue(b) : '';
      const sample = patient(aud.ids[0]);
      const st = BROADCAST_STATUS[b.status];
      const s = b.stats;

      let when;
      let whenSub;
      if (b.status === 'sent') [when, whenSub] = [`Sent ${rel(b.sentAt, t)}`, `${dateY(b.sentAt)}, ${time(b.sentAt)}`];
      else if (b.status === 'scheduled') [when, whenSub] = [`Sends ${until(b.scheduledAt, t)}`, `${shortDay(b.scheduledAt)}, ${time(b.scheduledAt)}`];
      else if (b.status === 'sending') [when, whenSub] = ['Sending now', b.startedAt ? `Started ${time(b.startedAt)}` : ''];
      else [when, whenSub] = ['Not scheduled', `Draft since ${shortDay(b.createdAt)}`];
      let reach;
      let reachSub;
      if (s) [reach, reachSub] = [s.sent, `${pct(s.sent ? s.delivered / s.sent : 0)} delivered`];
      else if (b.status === 'sending') [reach, reachSub] = [b.total || aud.ids.length, `${num(b.progress || 0)} handed over`];
      else [reach, reachSub] = [aud.ids.length, 'if sent now'];
      const facts = [
        ['users', 'Audience', audienceLabel(b.audience), `${plural(aud.total, 'patient')} in group`],
        ['clock', 'When', when, whenSub],
        ['send', 'Recipients', num(reach), reachSub],
      ];
      const leftOut =
        open && aud.excluded ? `${num(aud.excluded)} left out without WhatsApp consent${aud.optedOut && aud.pending ? ` (${num(aud.optedOut)} opted out, ${num(aud.pending)} not asked yet)` : ''}` : '';

      let visual;
      if (s) visual = funnel(s);
      else if (tpl)
        visual = html`<div class="wa-preview bc__preview">${waMessage(tpl, sample ? broadcastVars(tpl, b.fill, sample) : null, { labels: varLabels(tpl) })}${
          sample ? html`<p class="bc__as">${icon('eye', 13)} As ${sample.first} ${sample.last[0]}. sees it</p>` : ''
        }</div>`;
      else visual = html`<div class="bc__gone">${icon('template', 18)} Its template was deleted</div>`;

      const more = html`<button type="button" class="btn btn--ghost btn--icon btn--sm" data-action="cmp-bc-more" data-id="${b.id}" aria-label="More actions for ${b.name}">${icon('more', 16)}</button>`;
      let actions;
      if (open)
        actions = html`<button type="button" class="btn btn--sm btn--wa" data-action="cmp-send" data-id="${b.id}" ${issue ? html`disabled title="${issue}"` : ''}>${icon('send', 14)} Send now</button>
          <a class="btn btn--sm" href="#/campaigns/${b.id}/edit">${icon('edit', 14)} ${issue.startsWith('Fill in') ? 'Finish' : 'Edit'}</a><span class="grow"></span>${more}`;
      else if (b.status === 'sent')
        actions = html`<button type="button" class="btn btn--sm" data-action="cmp-dup" data-id="${b.id}">${icon('copy', 14)} Duplicate</button>
          <span class="grow"></span><span class="bc__booked">${icon('calendarPlus', 15)} <b class="tnum">${num(s?.booked || 0)}</b> booked</span>`;
      else actions = html`<span class="bc__pace">${icon('clock', 14)} Messages go out at WhatsApp's pace. You can leave this page.</span>`;

      const progress = b.status === 'sending' ? Math.min(1, (b.progress || 0) / (b.total || 1)) : 0;
      return html`<article class="card bc is-${b.status}" data-bc="${b.id}">
        <header class="bc__head">
          <span class="bc__ico">${icon('megaphone', 17)}</span>
          <div class="bc__title"><h3 class="bc__name" title="${b.name}">${b.name}</h3><code class="bc__tpl">${tpl?.name || 'template deleted'}</code></div>
          ${pill(st.label, st.tone, { dot: true })}
        </header>
        <dl class="bc__facts">${facts.map(
          ([ico, label, value, sub]) => html`<div><dt>${icon(ico, 13)} ${label}</dt><dd title="${value}">${value}</dd>${sub ? html`<dd class="bc__sub" title="${sub}">${sub}</dd>` : ''}</div>`,
        )}</dl>
        <div class="bc__body">
          ${leftOut ? html`<p class="bc__note bc__note--line" title="${leftOut}">${icon('lock', 14)}<span>${leftOut}</span></p>` : ''}
          ${issue ? html`<p class="bc__note is-warn">${icon('alert', 14)}<span>${issue}</span></p>` : ''}
          ${b.status === 'sending'
            ? html`<div class="bc__progress" role="progressbar" aria-valuemin="0" aria-valuemax="${b.total || 0}" aria-valuenow="${b.progress || 0}" aria-label="Delivery progress"><i style="width:${(progress * 100).toFixed(1)}%"></i></div>`
            : ''}
          ${visual}
        </div>
        <footer class="bc__foot">${actions}</footer>
      </article>`;
    }

    // ---- Templates ----
    function tplCard(t, usage) {
      const c = TEMPLATE_CATEGORY[t.category];
      const st = TEMPLATE_STATUS[t.status];
      const u = usage.get(t.name) || { sent: 0, read: 0, replied: 0 };
      let action;
      if (t.status === 'approved' && t.category === 'authentication') action = html`<span class="tpl__aside">${icon('lock', 14)} Sent by the patient portal</span>`;
      else if (t.status === 'approved') action = html`<a class="btn btn--sm btn--wa-soft" href="#/campaigns/new/${t.id}">${icon('megaphone', 14)} Use in broadcast</a>`;
      else if (t.status === 'pending') action = html`<span class="tpl__aside">${icon('clock', 14)} Waiting for Meta</span>`;
      else action = html`<a class="btn btn--sm" href="#/campaigns/templates/${t.id}/edit">${icon('edit', 14)} Edit and resubmit</a>`;
      return html`<article class="card tpl is-${t.status}">
        <header class="tpl__head">
          <div class="tpl__title"><h3 class="tpl__name">${t.name}</h3>
            <div class="tpl__meta">${pill(c.label, c.tone, { sm: true })}<span>${icon('globe', 13)} ${t.language}</span><span>${icon('clock', 13)} ${t.status === 'pending' ? rel(t.updatedAt, now()) : date(t.updatedAt)}</span></div>
          </div>
          ${pill(st.label, st.tone, { dot: true })}
        </header>
        <div class="tpl__body">
          ${t.status === 'pending' ? html`<p class="bc__note">${icon('clock', 14)}<span>In review. Meta usually decides within minutes, at most 24 hours.</span></p>` : ''}
          ${t.status === 'rejected' && t.reason ? html`<p class="bc__note is-bad">${icon('alert', 14)}<span><b>Rejected:</b> ${t.reason}</span></p>` : ''}
          <div class="wa-preview tpl__preview">${waMessage(t, null, { labels: varLabels(t) })}</div>
          <dl class="tpl__usage">
            <div><dt>Sent</dt><dd class="tnum">${num(u.sent)}</dd></div>
            <div><dt>Read</dt><dd class="tnum">${u.sent ? pct(u.read / u.sent) : '—'}</dd></div>
            <div><dt>Replied</dt><dd class="tnum">${u.sent ? pct(u.replied / u.sent) : '—'}</dd></div>
          </dl>
        </div>
        <footer class="tpl__foot">${action}<span class="grow"></span><button type="button" class="btn btn--ghost btn--icon btn--sm" data-action="cmp-tpl-more" data-id="${t.id}" aria-label="More actions for ${t.name}">${icon('more', 16)}</button></footer>
      </article>`;
    }

    function body() {
      if (tab === 'broadcasts') {
        const all = db().broadcasts;
        const list = all.filter((b) => inFilter(b, bfilter)).sort((a, b) => B_ORDER[a.status] - B_ORDER[b.status] || (b.sentAt || b.scheduledAt || b.createdAt) - (a.sentAt || a.scheduledAt || a.createdAt));
        if (!all.length)
          return setHTML(R('body'), html`<div class="card">${empty('No broadcasts yet', 'Send an approved template to a group of patients, like everyone due a flu shot.', 'megaphone', html`<a class="btn btn--sm btn--primary" href="#/campaigns/new">${icon('megaphone', 15)} New broadcast</a>`)}</div>`);
        if (!list.length) return setHTML(R('body'), html`<div class="card">${empty(`No ${B_FILTERS.find(([k]) => k === bfilter)[1].toLowerCase()} broadcasts`, 'Pick another filter to see the rest.', 'megaphone')}</div>`);
        return setHTML(R('body'), html`<div class="bc-grid">${list.map(bcCard)}</div>`);
      }
      const q = query.trim().toLowerCase();
      const list = db().templates.filter((t) => (cat === 'all' || t.category === cat) && (tstatus === 'all' || t.status === tstatus) && (!q || t.name.includes(q.replace(/\s+/g, '_')) || t.body.toLowerCase().includes(q)));
      if (!list.length) return setHTML(R('body'), html`<div class="card">${empty('No templates match', q ? `Nothing matches “${query.trim()}”. Try another word or filter.` : 'Try another filter.', 'template')}</div>`);
      const usage = templateUsage();
      setHTML(R('body'), html`<div class="tpl-grid">${list.map((t) => tplCard(t, usage))}</div>`);
    }

    function render() {
      header();
      stats();
      tabs();
      filters();
      body();
    }

    // ---- Actions ----
    const findBc = (id) => db().broadcasts.find((b) => b.id === id);
    const findTpl = (id) => db().templates.find((t) => t.id === id);
    async function sendNow(id) {
      const b = findBc(id);
      if (!b) return;
      const why = sendBlock() || broadcastIssue(b);
      if (why) return toast(why, { tone: 'warn' });
      const n = audience(b.audience).ids.length;
      const yes = await confirmDialog({ title: `Send “${b.name}” now?`, text: `It goes to ${plural(n, 'patient')} who opted in to WhatsApp. A broadcast can't be recalled once it's sent.`, confirm: `Send to ${num(n)}` });
      if (!yes) return;
      // It may have gone out (its schedule came due) while the dialog was open.
      if (!sendBroadcast(id)) return toast(`“${b.name}” has already been sent or can't be sent right now.`, { tone: 'warn' });
      toast(`Sending “${b.name}” to ${plural(n, 'patient')}`);
    }

    const off = onAll({
      click: {
        'cmp-bf': (el) => {
          bfilter = el.dataset.v;
          filters();
          body();
        },
        'cmp-cat': (el) => {
          cat = el.dataset.v;
          filters();
          body();
        },
        'cmp-status': (el) => {
          tstatus = el.dataset.v;
          filters();
          body();
        },
        'cmp-send': (el) => sendNow(el.dataset.id),
        'cmp-dup': (el) => {
          if (duplicateBroadcast(el.dataset.id)) toast('Copied to drafts');
        },
        'cmp-bc-more': (el) => {
          const b = findBc(el.dataset.id);
          if (!b) return;
          openPopover(
            el,
            html`<div class="menu">
              ${b.status !== 'sent' ? html`<a class="menu__item" href="#/campaigns/${b.id}/edit">${icon('edit', 16)} Edit</a>` : ''}
              <button type="button" class="menu__item" data-action="cmp-dup" data-id="${b.id}">${icon('copy', 16)} Duplicate</button>
              ${b.status === 'scheduled' ? html`<button type="button" class="menu__item" data-action="cmp-unschedule" data-id="${b.id}">${icon('clock', 16)} Cancel schedule</button>` : ''}
              ${b.status === 'draft' ? html`<div class="menu__sep"></div><button type="button" class="menu__item is-danger" data-action="cmp-delete" data-id="${b.id}">${icon('trash', 16)} Delete draft</button>` : ''}
            </div>`,
            { align: 'end', width: 200 },
          );
        },
        'cmp-unschedule': (el) => {
          const undo = unscheduleBroadcast(el.dataset.id);
          if (undo) toast('Moved back to drafts', { undo });
        },
        'cmp-delete': (el) => {
          const b = findBc(el.dataset.id);
          const undo = deleteBroadcast(el.dataset.id);
          if (undo) toast(`Deleted “${b.name}”`, { undo });
        },
        'cmp-tpl-more': (el) => {
          const t = findTpl(el.dataset.id);
          if (!t) return;
          openPopover(
            el,
            html`<div class="menu">
              ${t.status === 'approved' && t.category !== 'authentication' ? html`<a class="menu__item" href="#/campaigns/new/${t.id}">${icon('megaphone', 16)} Use in broadcast</a>` : ''}
              ${t.status === 'rejected' ? html`<a class="menu__item" href="#/campaigns/templates/${t.id}/edit">${icon('edit', 16)} Edit and resubmit</a>` : ''}
              <a class="menu__item" href="#/campaigns/templates/${t.id}/copy">${icon('copy', 16)} Duplicate</a>
              <div class="menu__sep"></div>
              <button type="button" class="menu__item is-danger" data-action="cmp-tpl-del" data-id="${t.id}">${icon('trash', 16)} Delete</button>
            </div>`,
            { align: 'end', width: 210 },
          );
        },
        'cmp-tpl-del': async (el) => {
          const t = findTpl(el.dataset.id);
          if (!t) return;
          const why = templateInUse(t.id);
          if (why) return toast(why, { tone: 'warn' });
          const yes = await confirmDialog({ title: `Delete ${t.name}?`, text: 'Messages already sent keep their text. To use it again you would submit it to Meta again.', confirm: 'Delete template', danger: true });
          if (!yes) return;
          const undo = deleteTemplate(t.id);
          if (undo) toast(`${t.name} deleted`, { undo });
        },
      },
      input: {
        'cmp-q': (el) => {
          query = el.value;
          body();
        },
      },
    });

    render();
    // Keep "Sends in 3 h" and "Sent 5 min ago" current.
    const timer = setInterval(() => body(), 60_000);
    return {
      update(p) {
        if (p.section && p.section !== 'templates') return location.replace('#/campaigns');
        const next = p.section === 'templates' ? 'templates' : 'broadcasts';
        if (next === tab) return;
        tab = next;
        tabs();
        filters();
        body();
        window.scrollTo(0, 0);
      },
      refresh() {
        header();
        stats();
        tabs();
        // Rebuilding the filters would drop focus from the search box while typing.
        if (!R('filters').contains(document.activeElement)) filters();
        body();
      },
      unmount() {
        clearInterval(timer);
        off();
      },
    };
  },
};
