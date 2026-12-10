import { html, setHTML, onAll, keepInputs } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db, update, reset, exportJSON } from '../core/store.js';
import { now } from '../core/clock.js';
import { dayKey, num, initials, parseHHMM, DAY } from '../core/format.js';
import { me, patient } from '../core/select.js';
import { templateById, templateVars, fillTemplate, uid } from '../core/ops.js';
import { pill, avatar, bubble } from '../core/ui.js';
import { WEEKDAYS } from '../data/defs.js';
import { prefs, setPrefs } from '../core/prefs.js';
import { download } from '../core/download.js';
import { popIn } from '../core/anim.js';
import { hbars } from '../ui/charts.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/overlay.js';
import { inviteMember, connectWhatsApp } from '../ui/forms.js';

const SECTIONS = [
  ['clinic', 'Clinic', 'building'],
  ['whatsapp', 'WhatsApp', 'wa'],
  ['reminders', 'Reminders', 'clock'],
  ['auto-replies', 'Auto-replies', 'zap'],
  ['team', 'Team', 'users'],
  ['privacy', 'Privacy', 'shield'],
  ['appearance', 'Appearance', 'palette'],
  ['data', 'Data', 'database'],
];
const ZONES = [
  ['America/Los_Angeles', 'Pacific Time (Los Angeles)'],
  ['America/Denver', 'Mountain Time (Denver)'],
  ['America/Chicago', 'Central Time (Chicago)'],
  ['America/New_York', 'Eastern Time (New York)'],
  ['Europe/London', 'UK Time (London)'],
  ['Europe/Berlin', 'Central European Time (Berlin)'],
  ['Asia/Dubai', 'Gulf Time (Dubai)'],
  ['Asia/Kolkata', 'India Time (Kolkata)'],
  ['Asia/Singapore', 'Singapore Time'],
  ['Australia/Sydney', 'Australian Eastern Time (Sydney)'],
];
const OFFSETS = [
  [72, '3 days before'],
  [48, '2 days before'],
  [24, '1 day before'],
  [12, '12 hours before'],
  [2, '2 hours before'],
];
const FIELDS = ['messages', 'message_template_status_update', 'account_update', 'phone_number_quality_update'];
const STEPS = [
  ['Create a Meta app', 'In Meta for Developers, create a Business app and add the WhatsApp product.'],
  ["Add the clinic's number", 'Register and verify the phone number patients will message.'],
  ['Create a permanent access token', 'Use a system user in Business Settings so the token does not expire.'],
  ['Host the webhook', "Deploy an HTTPS endpoint that answers Meta's verification request with your verify token."],
  ['Subscribe to messages', 'Subscribe the app to the messages field so replies reach the inbox.'],
  ['Get templates approved', 'Submit reminder and recall templates for review before going live.'],
];
const ACCENTS = [
  ['harbor', '#173c66', 'Harbor'],
  ['teal', '#0b6b7d', 'Tide'],
  ['rose', '#a3265f', 'Rose'],
  ['ink', '#1c2530', 'Graphite'],
];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const checked = (c) => (c ? 'checked' : '');
const selected = (c) => (c ? 'selected' : '');
const sw = (attrs, on, label) => html`<span class="switch"><input type="checkbox" ${attrs} ${checked(on)} aria-label="${label}" /><span></span></span>`;

function hoursSummary(hours) {
  const groups = [];
  for (const i of ORDER) {
    const h = hours[i];
    const key = h.closed ? 'closed' : `${h.open}–${h.close}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.days.push(i);
    else groups.push({ key, days: [i] });
  }
  return groups
    .filter((g) => g.key !== 'closed')
    .map((g) => `${WEEKDAYS[g.days[0]]}${g.days.length > 1 ? `–${WEEKDAYS[g.days[g.days.length - 1]]}` : ''} ${g.key}`)
    .join(', ');
}

export default {
  mount(root, params) {
    const valid = (s) => SECTIONS.some(([k]) => k === s);
    let section = valid(params.section) ? params.section : 'clinic';
    root.innerHTML = String(html`<div class="settings"><nav class="subnav" data-anim data-region="subnav" aria-label="Settings sections"></nav><div class="set-sec" data-anim data-region="sec"></div></div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);

    function header() {
      const label = SECTIONS.find(([k]) => k === section)[1];
      setHeader({ title: 'Settings', sub: `${label} · ${db().clinic.name}` });
      setHTML(
        R('subnav'),
        SECTIONS.map(([k, l, ico]) => html`<a href="#/settings/${k}" class="${k === section ? 'is-active' : ''}" ${k === section ? 'aria-current="page"' : ''}>${icon(ico, 16)} ${l}</a>`),
      );
    }

    const head = (title, sub, extra = '') =>
      html`<div class="row wrap"><div class="grow"><h2 class="set-head__title">${title}</h2><p class="set-head__sub">${sub}</p></div>${extra}</div>`;

    // ---- Sections ----------------------------------------------------------------
    function clinic() {
      const c = db().clinic;
      const wa = db().whatsapp;
      return html`${head('Clinic', 'Details used in bookings, reminders and your WhatsApp profile.')}
        <div class="set-split">
          <form class="card" id="set-clinic" data-submit="set-clinic-save" novalidate>
            <div class="card__body form">
              <div class="form-grid">
                <div class="field full"><label class="field__label" for="sc-name">Clinic name</label><input class="input" id="sc-name" name="name" value="${c.name}" /></div>
                <div class="field"><label class="field__label" for="sc-phone">Front desk phone</label><input class="input" id="sc-phone" name="phone" type="tel" value="${c.phone}" /></div>
                <div class="field"><label class="field__label" for="sc-email">Email</label><input class="input" id="sc-email" name="email" type="email" value="${c.email}" /></div>
                <div class="field full"><label class="field__label" for="sc-address">Address</label><input class="input" id="sc-address" name="address" value="${c.address}" /></div>
                <div class="field"><label class="field__label" for="sc-tz">Time zone</label><select class="select" id="sc-tz" name="timezone">${ZONES.map(([k, l]) => html`<option value="${k}" ${selected(c.timezone === k)}>${l}</option>`)}</select></div>
                <div class="field"><label class="field__label" for="sc-slot">Booking slot length</label><select class="select" id="sc-slot" name="slotMins">${[10, 15, 20, 30].map((m) => html`<option value="${m}" ${selected(c.slotMins === m)}>${m} minutes</option>`)}</select></div>
              </div>
              <div class="field"><span class="field__label">Opening hours</span>
                <div class="hours">${ORDER.map((i) => {
                  const h = c.hours[i];
                  return html`<span class="hours__day">${WEEKDAYS[i]}</span>
                    <input class="input input--sm" type="time" name="open${i}" value="${h.open}" ${h.closed ? 'disabled' : ''} aria-label="${WEEKDAYS[i]} opens" />
                    <input class="input input--sm" type="time" name="close${i}" value="${h.close}" ${h.closed ? 'disabled' : ''} aria-label="${WEEKDAYS[i]} closes" />
                    <label class="check-row small"><input type="checkbox" class="checkbox" name="closed${i}" data-change="set-closed" data-i="${i}" ${checked(h.closed)} /> Closed</label>`;
                })}</div>
              </div>
              <p class="field__error" data-slot="error"></p>
            </div>
            <div class="card__foot row"><span class="grow muted small">Lunch break 12:30–1:30 is kept free on full days.</span><button type="submit" class="btn btn--primary">${icon('check', 16)} Save changes</button></div>
          </form>
          <aside class="card">
            <header class="card__head"><h2 class="card__title">What patients see</h2></header>
            <div class="profile-preview">
              <span class="av av--xl" style="--h:255">${initials(wa.displayName)}</span>
              <div class="profile-preview__name">${wa.displayName}${wa.verified ? html`<span style="color:var(--sky)">${icon('verified', 16)}</span>` : ''}</div>
              <div class="muted small">Business account · Medical &amp; health</div>
              <dl class="dl">
                <dt>${icon('pin', 15)}</dt><dd style="text-align:left">${c.address}</dd>
                <dt>${icon('clock', 15)}</dt><dd style="text-align:left">${hoursSummary(c.hours)}</dd>
                <dt>${icon('phone', 15)}</dt><dd style="text-align:left">${c.phone}</dd>
                <dt>${icon('mail', 15)}</dt><dd style="text-align:left">${c.email}</dd>
              </dl>
            </div>
          </aside>
        </div>`;
    }

    function whatsapp() {
      const wa = db().whatsapp;
      const done = wa.checklist.filter(Boolean).length;
      return html`${head('WhatsApp', 'Your WhatsApp Business number and how messages reach this app.')}
        <section class="card">
          <header class="card__head"><span class="card__icon is-green">${icon('wa', 16)}</span><h2 class="card__title grow">Connection</h2>${pill(wa.connected ? 'Connected' : 'Disconnected', wa.connected ? 'green' : 'gray', { dot: true })}</header>
          <div class="card__body col" style="gap:16px">
            ${wa.connected
              ? html`<div class="row" style="gap:12px">${avatar(wa.displayName, 'lg', 'wa')}<div class="grow"><div class="row tight strong">${wa.displayName}${
                  wa.verified ? html`<span style="color:var(--sky)" title="Verified business">${icon('verified', 16)}</span>` : ''
                }</div><div class="muted small">${wa.number}</div></div></div>
                <div class="facts">
                  <div class="fact"><div class="fact__label">Quality rating</div><div class="fact__value"><span class="quality"><i></i><i></i><i></i></span> ${wa.quality === 'high' ? 'High' : wa.quality}</div></div>
                  <div class="fact"><div class="fact__label">Messaging limit</div><div class="fact__value">${wa.tier} / 24 h</div></div>
                  <div class="fact"><div class="fact__label">Business account ID</div><div class="fact__value mono">${wa.wabaId}<button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="set-copy" data-v="${wa.wabaId}" aria-label="Copy business account ID">${icon('copy', 13)}</button></div></div>
                  <div class="fact"><div class="fact__label">Phone number ID</div><div class="fact__value mono">${wa.phoneId}<button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="set-copy" data-v="${wa.phoneId}" aria-label="Copy phone number ID">${icon('copy', 13)}</button></div></div>
                </div>
                <div class="row wrap"><button type="button" class="btn btn--wa" data-action="set-wa-test">${icon('send', 15)} Send test message</button><button type="button" class="btn btn--danger" data-action="set-wa-off">${icon('x', 15)} Disconnect</button></div>`
              : html`<div class="row wrap"><p class="grow muted">No number connected. Patients can't reach you on WhatsApp until you connect one.</p><button type="button" class="btn btn--wa" data-action="set-wa-on">${icon('link', 15)} Connect a number</button></div>`}
          </div>
        </section>
        <form class="card" id="set-webhook" data-submit="set-webhook-save" novalidate>
          <header class="card__head"><span class="card__icon">${icon('link', 16)}</span><div class="grow"><h2 class="card__title">Webhook</h2><p class="card__sub">Where Meta sends incoming messages and delivery updates.</p></div></header>
          <div class="card__body form">
            <div class="field"><label class="field__label" for="wh-url">Callback URL</label><div class="row"><input class="input mono" id="wh-url" name="webhookUrl" value="${wa.webhookUrl}" /><button type="button" class="btn btn--icon" data-action="set-copy-field" data-field="webhookUrl" aria-label="Copy callback URL">${icon('copy', 15)}</button></div></div>
            <div class="field"><label class="field__label" for="wh-token">Verify token</label><div class="row"><input class="input mono" id="wh-token" name="verifyToken" value="${wa.verifyToken}" /><button type="button" class="btn" data-action="set-token">${icon('refresh', 15)} Generate</button></div></div>
            <div class="field"><span class="field__label">Subscribed fields</span><div class="chips">${FIELDS.map(
              (f) => html`<label class="chip"><input type="checkbox" class="checkbox" name="fields" value="${f}" ${checked(wa.fields.includes(f))} /> <span class="mono">${f}</span></label>`,
            )}</div></div>
          </div>
          <div class="card__foot row"><span class="grow"></span><button type="submit" class="btn btn--primary">${icon('check', 16)} Save webhook</button></div>
        </form>
        <section class="card">
          <header class="card__head"><span class="card__icon is-amber">${icon('zap', 16)}</span><div class="grow"><h2 class="card__title">Go-live checklist</h2><p class="card__sub">${done} of ${STEPS.length} done. This app runs on demo data until it is connected to a server.</p></div></header>
          <div class="steps">${STEPS.map(
            ([title, desc], i) => html`<label class="step ${wa.checklist[i] ? 'is-done' : ''}"><input type="checkbox" class="checkbox" data-change="set-step" data-i="${i}" ${checked(wa.checklist[i])} /><div><div class="step__title">${title}</div><div class="step__desc">${desc}</div></div></label>`,
          )}</div>
        </section>`;
    }

    function reminders() {
      const s = db();
      const r = s.reminders;
      const tpls = s.templates.filter((t) => t.status === 'approved' && t.category === 'utility');
      const tpl = templateById(r.templateId) || tpls[0];
      const t = now();
      const recent = s.appointments.filter((a) => a.reminder && t - a.reminder.sentAt < 28 * DAY);
      const count = (states) => recent.filter((a) => states.includes(a.reminder.state)).length;
      const sample = s.appointments.find((a) => a.start > t && patient(a.patientId)?.consent === 'opted_in');
      const sp = sample ? patient(sample.patientId) : null;
      return html`${head('Reminders', 'Automatic WhatsApp reminders before each appointment.')}
        <section class="card">
          <div class="setting"><div class="setting__text"><div class="setting__title">Send appointment reminders</div><div class="setting__desc">Patients who opted in get a reminder before every visit.</div></div>${sw('data-change="set-rem-on"', r.enabled, 'Send appointment reminders')}</div>
          <div class="setting"><div class="setting__text"><div class="setting__title">When to send</div><div class="setting__desc">Pick one or more.</div></div><div class="chips">${OFFSETS.map(
            ([h, l]) => html`<button type="button" class="chip chip--sm ${r.offsets.includes(h) ? 'is-active' : ''}" data-action="set-rem-offset" data-h="${h}" aria-pressed="${String(r.offsets.includes(h))}">${l}</button>`,
          )}</div></div>
          <div class="setting"><div class="setting__text"><div class="setting__title">Day-before send time</div><div class="setting__desc">For reminders sent a day or more ahead.</div></div><input class="input input--sm" style="width:auto" type="time" value="${r.sendAt}" data-change="set-rem-time" aria-label="Send time" /></div>
          <div class="setting"><div class="setting__text"><div class="setting__title">Template</div><div class="setting__desc">Must be an approved utility template.</div></div><select class="select select--sm select--auto" data-change="set-rem-tpl" aria-label="Reminder template">${tpls.map(
            (x) => html`<option value="${x.id}" ${selected(x.id === tpl?.id)}>${x.name}</option>`,
          )}</select></div>
          <div class="setting"><div class="setting__text"><div class="setting__title">Ask patients to confirm</div><div class="setting__desc">Adds Confirm and Reschedule buttons. Confirmed visits turn green in the schedule.</div></div>${sw('data-change="set-rem-confirm"', r.askConfirm, 'Ask patients to confirm')}</div>
        </section>
        <div class="set-split">
          <section class="card"><header class="card__head"><h2 class="card__title grow">Last 4 weeks</h2><span class="muted small">${num(recent.length)} sent</span></header><div class="card__body">${hbars(
            [
              { label: 'Delivered', value: count(['delivered', 'read', 'confirmed', 'reschedule']), color: 'var(--sky)' },
              { label: 'Read', value: count(['read', 'confirmed', 'reschedule']), color: 'var(--violet)' },
              { label: 'Confirmed', value: count(['confirmed']), color: 'var(--wa)' },
              { label: 'Asked to reschedule', value: count(['reschedule']), color: 'var(--amber)' },
              { label: 'Not delivered', value: count(['failed']), color: 'var(--red)' },
            ],
            { max: recent.length || 1 },
          )}</div></section>
          <section class="card"><header class="card__head"><h2 class="card__title">Preview</h2></header><div class="card__body"><div class="wa-preview">${
            tpl ? bubble(fillTemplate(tpl, templateVars(tpl, sp, sample)), r.askConfirm ? tpl.buttons : []) : html`<p class="muted small">No approved utility template.</p>`
          }</div></div></section>
        </div>`;
    }

    function autoReplies() {
      const a = db().autoReplies;
      return html`${head('Auto-replies', 'Instant answers that go out without anyone typing.')}
        <form class="card" id="set-auto" data-submit="set-auto-save" novalidate>
          <div class="setting"><div class="setting__text"><div class="setting__title">Away message</div><div class="setting__desc">Sent once when someone writes outside opening hours.</div></div>${sw('name="awayOn"', a.away.enabled, 'Away message')}</div>
          <div style="padding:0 16px 14px"><textarea class="textarea" name="awayText" rows="3" aria-label="Away message">${a.away.text}</textarea></div>
          <div class="setting"><div class="setting__text"><div class="setting__title">Greeting for new contacts</div><div class="setting__desc">Sent to people who message the clinic for the first time.</div></div>${sw('name="greetOn"', a.greeting.enabled, 'Greeting')}</div>
          <div style="padding:0 16px 14px"><textarea class="textarea" name="greetText" rows="3" aria-label="Greeting message">${a.greeting.text}</textarea></div>
          <div class="card__foot row"><span class="grow"></span><button type="submit" class="btn btn--primary">${icon('check', 16)} Save messages</button></div>
        </form>
        <section class="card">
          <header class="card__head"><div class="grow"><h2 class="card__title">Keyword replies</h2><p class="card__sub">Answer common questions when a message contains a keyword.</p></div></header>
          <div>${a.rules.map(
            (r) => html`<div class="rule">${sw(`data-change="set-rule-toggle" data-id="${r.id}"`, r.enabled, `Enable ${r.keyword}`)}<span><span class="kw">${r.keyword}</span></span><span class="small">${r.reply}</span><button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="set-rule-del" data-id="${r.id}" aria-label="Delete rule">${icon('trash', 14)}</button></div>`,
          )}</div>
          <form class="card__foot" id="set-rule-new" data-submit="set-rule-add" novalidate><div class="row wrap"><input class="input input--sm" name="kw" placeholder="Keyword" style="width:150px" aria-label="Keyword" /><input class="input input--sm" name="reply" placeholder="Reply text" style="flex:1;min-width:200px" aria-label="Reply text" /><button type="submit" class="btn btn--sm">${icon('plus', 14)} Add rule</button></div></form>
        </section>
        <section class="card">
          <header class="card__head"><div class="grow"><h2 class="card__title">Saved replies</h2><p class="card__sub">One-click answers in the inbox composer.</p></div></header>
          <div>${db().savedReplies.map(
            (r) => html`<div class="rule" style="grid-template-columns:150px minmax(0,1fr) auto"><span class="strong small">${r.title}</span><span class="small muted">${r.text}</span><button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="set-saved-del" data-id="${r.id}" aria-label="Delete saved reply">${icon('trash', 14)}</button></div>`,
          )}</div>
          <form class="card__foot" id="set-saved-new" data-submit="set-saved-add" novalidate><div class="row wrap"><input class="input input--sm" name="title" placeholder="Title" style="width:150px" aria-label="Title" /><input class="input input--sm" name="text" placeholder="Reply text" style="flex:1;min-width:200px" aria-label="Reply text" /><button type="submit" class="btn btn--sm">${icon('plus', 14)} Add reply</button></div></form>
        </section>`;
    }

    function team() {
      const myId = me().id;
      const tone = { Admin: 'indigo', Member: 'gray', Clinician: 'violet' };
      return html`${head('Team', 'People who can use the inbox, schedule and patient records.', html`<button type="button" class="btn btn--primary" data-action="set-invite">${icon('userPlus', 16)} Invite teammate</button>`)}
        <section class="card card--flush"><div class="table-wrap"><table class="table">
          <thead><tr><th>Name</th><th>Role</th><th>Access</th><th>Status</th><th class="w-actions"><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>${db().team.map(
            (u) => html`<tr>
              <td><div class="row">${avatar(u.name, 'sm', u.id)}<div class="col"><span class="strong">${u.name}${u.id === myId ? ' (you)' : ''}</span><span class="muted small">${u.email}</span></div></div></td>
              <td>${u.role}</td>
              <td>${pill(u.access, tone[u.access] || 'gray')}</td>
              <td>${u.status === 'active' ? pill('Active', 'green', { dot: true }) : pill('Invited', 'amber', { dot: true })}</td>
              <td class="w-actions">${u.id !== myId && u.access !== 'Clinician' ? html`<button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="set-remove" data-id="${u.id}" aria-label="Remove ${u.name}">${icon('trash', 14)}</button>` : ''}</td>
            </tr>`,
          )}</tbody>
        </table></div></section>`;
    }

    function privacy() {
      const p = db().privacy;
      return html`${head('Privacy', 'Consent and data rules for WhatsApp messaging.')}
        <section class="card">
          <div class="setting"><div class="setting__text"><div class="setting__title">Only message patients who opted in</div><div class="setting__desc">Blocks free-form messages to patients whose consent is pending.</div></div>${sw('data-change="set-priv" data-k="requireOptIn"', p.requireOptIn, 'Only message patients who opted in')}</div>
          <div class="setting"><div class="setting__text"><div class="setting__title">Hide clinical details in the inbox</div><div class="setting__desc">Allergies and conditions stay on the patient profile only.</div></div>${sw('data-change="set-priv" data-k="hideClinical"', p.hideClinical, 'Hide clinical details in the inbox')}</div>
          <div class="setting"><div class="setting__text"><div class="setting__title">Keep conversations for</div><div class="setting__desc">Older chats are deleted automatically.</div></div><select class="select select--sm select--auto" data-change="set-retention" aria-label="Retention">${[12, 24, 36, 60].map(
            (m) => html`<option value="${m}" ${selected(p.retentionMonths === m)}>${m} months</option>`,
          )}</select></div>
          <form class="setting" id="set-optout" data-submit="set-optout-save" novalidate><div class="setting__text"><div class="setting__title">Opt-out keywords</div><div class="setting__desc">Patients who send one of these are marked as opted out.</div></div><input class="input input--sm" style="width:220px" name="words" value="${p.optOutWords}" aria-label="Opt-out keywords" /><button type="submit" class="btn btn--sm">Save</button></form>
        </section>
        <div class="banner banner--sky">${icon('shield', 16)} This app keeps its data in this browser only. Connect it to a secure server before storing real patient information.</div>`;
    }

    function appearance() {
      const p = prefs();
      return html`${head('Appearance', 'Saved in this browser for you only.')}
        <section class="card"><div class="card__body col" style="gap:20px">
          <div><div class="field__label" style="margin-bottom:8px">Theme</div><div class="choice-grid">${[
            ['system', 'Match system'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ].map(([k, l]) => html`<button type="button" class="choice ${p.theme === k ? 'is-active' : ''}" data-action="set-theme" data-v="${k}" aria-pressed="${String(p.theme === k)}"><span class="choice__art choice__art--${k}"></span>${l}</button>`)}</div></div>
          <div><div class="field__label" style="margin-bottom:8px">Accent colour</div><div class="swatches">${ACCENTS.map(
            ([k, c, l]) => html`<button type="button" class="swatch ${p.accent === k ? 'is-active' : ''}" style="background:${c}" data-action="set-accent" data-v="${k}" aria-label="${l}" title="${l}" aria-pressed="${String(p.accent === k)}"></button>`,
          )}</div></div>
          <div><div class="field__label" style="margin-bottom:8px">Density</div><div class="seg">${[
            ['comfortable', 'Comfortable'],
            ['compact', 'Compact'],
          ].map(([k, l]) => html`<button type="button" class="seg__btn ${p.density === k ? 'is-active' : ''}" data-action="set-density" data-v="${k}">${l}</button>`)}</div></div>
        </div></section>`;
    }

    function data() {
      const s = db();
      const size = new Blob([JSON.stringify(s)]).size;
      return html`${head('Data', 'Export or reset the information stored in this browser.')}
        <section class="card"><div class="card__body"><div class="facts">${[
          ['Patients', num(s.patients.length)],
          ['Appointments', num(s.appointments.length)],
          ['Conversations', num(s.conversations.length)],
          ['Stored size', `${(size / 1024 / 1024).toFixed(1)} MB`],
        ].map(([l, v]) => html`<div class="fact"><div class="fact__label">${l}</div><div class="fact__value">${v}</div></div>`)}</div></div></section>
        <section class="card">
          <div class="setting"><div class="setting__text"><div class="setting__title">Export everything</div><div class="setting__desc">Patients, appointments, conversations and settings as one JSON file.</div></div><button type="button" class="btn" data-action="set-export">${icon('download', 15)} Export JSON</button></div>
          <div class="setting"><div class="setting__text"><div class="setting__title">Reset demo data</div><div class="setting__desc">Start again with fresh sample patients. Appearance settings are kept.</div></div><button type="button" class="btn btn--danger" data-action="set-reset">${icon('refresh', 15)} Reset data</button></div>
        </section>`;
    }

    const VIEWS = { clinic, whatsapp, reminders, 'auto-replies': autoReplies, team, privacy, appearance, data };
    function renderSection() {
      header();
      setHTML(R('sec'), VIEWS[section]());
    }
    const err = (msg) => {
      setHTML(root.querySelector('[data-slot="error"]'), msg);
      return false;
    };
    const copy = (v) =>
      navigator.clipboard?.writeText(v).then(
        () => toast('Copied'),
        () => toast('Could not copy', { tone: 'warn' }),
      );

    const off = onAll({
      click: {
        'set-copy': (el) => copy(el.dataset.v),
        'set-copy-field': (el) => copy(root.querySelector(`[name="${el.dataset.field}"]`).value),
        'set-token': () => {
          const bytes = crypto.getRandomValues(new Uint8Array(9));
          root.querySelector('[name="verifyToken"]').value = `wpp-${[...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 14)}`;
          toast('New token generated. Save the webhook to keep it.');
        },
        'set-wa-test': () => toast(`Test message sent to ${db().whatsapp.number}`),
        'set-wa-on': () => connectWhatsApp(),
        'set-wa-off': async () => {
          if (!(await confirmDialog({ title: 'Disconnect WhatsApp?', text: 'Reminders, broadcasts and replies stop until you connect a number again.', confirm: 'Disconnect', danger: true }))) return;
          update((s) => (s.whatsapp.connected = false));
          toast('WhatsApp disconnected');
        },
        'set-rem-offset': (el) => {
          const h = Number(el.dataset.h);
          const cur = db().reminders.offsets;
          if (cur.includes(h) && cur.length === 1) return toast('Keep at least one reminder time.', { tone: 'warn' });
          update((s) => {
            s.reminders.offsets = cur.includes(h) ? cur.filter((x) => x !== h) : [...cur, h].sort((a, b) => b - a);
          });
        },
        'set-rule-del': (el) => update((s) => (s.autoReplies.rules = s.autoReplies.rules.filter((r) => r.id !== el.dataset.id))),
        'set-saved-del': (el) => update((s) => (s.savedReplies = s.savedReplies.filter((r) => r.id !== el.dataset.id))),
        'set-invite': () => inviteMember(),
        'set-remove': async (el) => {
          const u = db().team.find((x) => x.id === el.dataset.id);
          if (!(await confirmDialog({ title: `Remove ${u.name}?`, text: 'They lose access straight away. Their conversations become unassigned.', confirm: 'Remove', danger: true }))) return;
          update((s) => {
            s.team = s.team.filter((x) => x.id !== u.id);
            s.conversations.forEach((c) => c.assigneeId === u.id && (c.assigneeId = null));
          });
          toast(`${u.name} removed`);
        },
        'set-theme': (el) => {
          setPrefs({ theme: el.dataset.v });
          renderSection();
        },
        'set-accent': (el) => {
          setPrefs({ accent: el.dataset.v });
          renderSection();
        },
        'set-density': (el) => {
          setPrefs({ density: el.dataset.v });
          renderSection();
        },
        'set-export': () => {
          download(`whatsappplus-data-${dayKey(now())}.json`, exportJSON(), 'application/json');
          toast('Data exported');
        },
        'set-reset': async () => {
          if (!(await confirmDialog({ title: 'Reset all demo data?', text: 'Every change you made to patients, appointments and messages is replaced with fresh sample data.', confirm: 'Reset data', danger: true }))) return;
          reset();
          toast('Demo data reset');
        },
      },
      change: {
        'set-closed': (el) => {
          const i = el.dataset.i;
          root.querySelector(`[name="open${i}"]`).disabled = el.checked;
          root.querySelector(`[name="close${i}"]`).disabled = el.checked;
        },
        'set-step': (el) => update((s) => (s.whatsapp.checklist[Number(el.dataset.i)] = el.checked)),
        'set-rem-on': (el) => {
          update((s) => (s.reminders.enabled = el.checked));
          toast(el.checked ? 'Reminders turned on' : 'Reminders turned off');
        },
        'set-rem-confirm': (el) => update((s) => (s.reminders.askConfirm = el.checked)),
        'set-rem-time': (el) => el.value && update((s) => (s.reminders.sendAt = el.value)),
        'set-rem-tpl': (el) => update((s) => (s.reminders.templateId = el.value)),
        'set-rule-toggle': (el) => update((s) => (s.autoReplies.rules.find((r) => r.id === el.dataset.id).enabled = el.checked)),
        'set-priv': (el) => update((s) => (s.privacy[el.dataset.k] = el.checked)),
        'set-retention': (el) => update((s) => (s.privacy.retentionMonths = Number(el.value))),
      },
      submit: {
        'set-clinic-save': (form) => {
          const F = form.elements;
          if (!F.name.value.trim()) return err('The clinic needs a name.');
          const hours = [];
          for (let i = 0; i < 7; i++) {
            const closed = F[`closed${i}`].checked;
            const open = F[`open${i}`].value || '09:00';
            const close = F[`close${i}`].value || '17:00';
            const o = parseHHMM(open);
            const c = parseHHMM(close);
            if (!closed && o.h * 60 + o.m >= c.h * 60 + c.m) return err(`${WEEKDAYS[i]}: closing time must be after opening time.`);
            hours[i] = { closed, open, close };
          }
          update((s) =>
            Object.assign(s.clinic, {
              name: F.name.value.trim(),
              phone: F.phone.value.trim(),
              email: F.email.value.trim(),
              address: F.address.value.trim(),
              timezone: F.timezone.value,
              slotMins: Number(F.slotMins.value),
              hours,
            }),
          );
          toast('Clinic details saved');
        },
        'set-webhook-save': (form) => {
          const F = form.elements;
          if (!/^https:\/\/\S+$/.test(F.webhookUrl.value.trim())) return toast('The callback URL must start with https://', { tone: 'warn' });
          if (F.verifyToken.value.trim().length < 8) return toast('Use a verify token of at least 8 characters.', { tone: 'warn' });
          const fields = [...form.querySelectorAll('input[name="fields"]:checked')].map((i) => i.value);
          update((s) => Object.assign(s.whatsapp, { webhookUrl: F.webhookUrl.value.trim(), verifyToken: F.verifyToken.value.trim(), fields }));
          toast('Webhook saved');
        },
        'set-auto-save': (form) => {
          const F = form.elements;
          update((s) => {
            s.autoReplies.away = { enabled: F.awayOn.checked, text: F.awayText.value.trim() };
            s.autoReplies.greeting = { enabled: F.greetOn.checked, text: F.greetText.value.trim() };
          });
          toast('Auto-replies saved');
        },
        'set-rule-add': (form) => {
          const kw = form.elements.kw.value.trim().toLowerCase();
          const reply = form.elements.reply.value.trim();
          if (!kw || !reply) return toast('Add a keyword and a reply.', { tone: 'warn' });
          form.reset();
          update((s) => s.autoReplies.rules.push({ id: uid('r'), keyword: kw, reply, enabled: true }));
        },
        'set-saved-add': (form) => {
          const title = form.elements.title.value.trim();
          const text = form.elements.text.value.trim();
          if (!title || !text) return toast('Add a title and the reply text.', { tone: 'warn' });
          form.reset();
          update((s) => s.savedReplies.push({ id: uid('s'), title, text }));
        },
        'set-optout-save': (form) => {
          update((s) => (s.privacy.optOutWords = form.elements.words.value.trim()));
          toast('Opt-out keywords saved');
        },
      },
    });

    renderSection();
    return {
      refresh: () => keepInputs(root, renderSection),
      update(p) {
        section = valid(p.section) ? p.section : 'clinic';
        renderSection();
        popIn(R('sec'), { y: 8 });
      },
      unmount: off,
    };
  },
};
