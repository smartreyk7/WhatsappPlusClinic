// Settings: clinic, WhatsApp, reminders, auto-replies, team, privacy, appearance and data.
// Every field saves as soon as it changes; the section list says when the last change was kept.
import { html, raw, esc, setHTML, onAll, keepInputs } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db, update, reset, exportJSON, checkBackup, replaceAll, loadAppointments } from '../core/store.js';
import { now } from '../core/clock.js';
import { dayKey, dayLabel, num, pct, plural, parseHHMM, atTime, startOfDay, addDays, time, weekday, phoneDigits, DAY, HOUR, MIN } from '../core/format.js';
import { me, can, patient, clinician, openAt, nextOpening, weeklyOpenHours, autoRepliesFor, hoursFor, isOptOut } from '../core/select.js';
import { templateById, templateVars, uid, nudgeable, sendNudges, missedTemplate } from '../core/ops.js';
import { pill, avatar, ticks } from '../core/ui.js';
import { STATUS, CONSENT, TYPE_COLOR, REMINDER_STATE } from '../data/defs.js';
import { prefs, setPrefs } from '../core/prefs.js';
import { download, toCSV } from '../core/download.js';
import { popIn, reduced } from '../core/anim.js';
import { segBar, tip } from '../ui/charts.js';
import { LIVE } from '../config.js';
import { waMessage, waScreen } from '../ui/wa.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { confirmDialog, openModal, openPopover } from '../ui/overlay.js';
import { inviteMember, connectWhatsApp } from '../ui/forms.js';
import { weekFor } from './schedule.js';
import { exportPatientsCSV, patientsWithConsent } from './patients.js';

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
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
// The reminder ruler, furthest from the visit first. The first reminder picks from the
// left half, the nudge on the day from the right.
const RULER = [72, 48, 24, 12, 4, 2, 1];
const FIRST = [72, 48, 24, 12];
const NUDGE = [4, 2, 1];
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
const AUTO_MAX = 500;
// The timeline under each opening-hours row runs from 6 AM to 10 PM.
const DAY_FROM = 6 * 60;
const DAY_TO = 22 * 60;

// Kept across visits to the page.
let savedAt = 0;
let codeTab = 'send';
let setupShown = false; // Settings › WhatsApp › Check setup was pressed; the list then stays live

/** What the stored WhatsApp setup is missing: [ok, passing text, what to fix, where to fix it]. */
function setupChecks(s) {
  const wa = s.whatsapp;
  const ar = s.autoReplies;
  const rem = templateById(s.reminders.templateId);
  const blankAuto = [ar.away, ar.greeting].some((a) => a.enabled && !a.text.trim()) || ar.rules.some((r) => r.enabled && !(r.keyword.trim() && r.reply.trim()));
  return [
    [wa.connected, 'A WhatsApp number is connected', 'Connect a WhatsApp number.', { action: 'set-wa-on', label: 'Connect' }],
    [/^https:\/\/[^\s/]+\.[^\s]+$/.test(wa.webhookUrl.trim()), 'The callback URL uses https', 'Use a full callback URL that starts with https.', { sel: '#wh-url' }],
    [wa.verifyToken.trim().length >= 8, 'The verify token has at least 8 characters', 'Make the verify token at least 8 characters long.', { sel: '#wh-token' }],
    [wa.fields.includes('messages'), 'Patient messages are subscribed', 'Subscribe to messages, or patient replies never reach the inbox.', { sel: 'input[name="fields"][value="messages"]' }],
    [!s.reminders.enabled || rem?.status === 'approved', 'The reminder template is approved', rem ? `The reminder template “${rem.name}” is not approved yet. Choose an approved one.` : 'Choose a reminder template.', { href: '#/settings/reminders' }],
    [!s.reminders.missed?.enabled || !!missedTemplate(), 'The missed-visit message has an approved template', 'The missed-visit message is on, but missed_appointment is missing or not approved.', { href: '#/campaigns/templates' }],
    [!blankAuto, 'Every auto-reply that is on has its text', 'An auto-reply that is on has no text. Fill it in or turn it off.', { href: '#/settings/auto-replies' }],
  ];
}
let peopleView = 'all';
let tryText = 'Is there parking near you?';
let tryWhen = 'closed';
let tryFirst = true;

const checked = (c) => (c ? 'checked' : '');
const selected = (c) => (c ? 'selected' : '');
const sw = (attrs, on, label) => html`<span class="switch"><input type="checkbox" ${raw(attrs)} ${checked(on)} aria-label="${label}" /><span></span></span>`;
const mins = (hhmm) => {
  const { h, m } = parseHHMM(hhmm);
  return h * 60 + m;
};
const clock = (hhmm) => {
  const { h, m } = parseHHMM(hhmm);
  return time(atTime(startOfDay(now()), h, m));
};
const hoursLabel = (h) => (h === 24 ? '1 day' : h % 24 === 0 ? `${h / 24} days` : `${h} h`);
const beforeLabel = (h) => (h === 24 ? 'The day before' : h % 24 === 0 ? `${h / 24} days before` : `${h} hours before`);
const hrs = (n) => `${Number.isInteger(n) ? n : n.toFixed(1)} h`;

/** "Mon–Fri 8:30 AM–5:00 PM, Sat 9:00 AM–1:00 PM" */
export function hoursSummary(hours = db().clinic.hours) {
  const groups = [];
  for (const i of ORDER) {
    const h = hours[i];
    const key = h.closed ? 'closed' : `${clock(h.open)}–${clock(h.close)}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.days.push(i);
    else groups.push({ key, days: [i] });
  }
  const out = groups
    .filter((g) => g.key !== 'closed')
    .map((g) => `${DAY_SHORT[g.days[0]]}${g.days.length > 1 ? `–${DAY_SHORT[g.days[g.days.length - 1]]}` : ''} ${g.key}`);
  return out.join(', ') || 'Closed all week';
}

/** "Open now, until 5:00 PM" or "Closed, opens Mon 8:30 AM" */
function openState(t = now()) {
  if (openAt(t)) return { open: true, text: `Open now, until ${time(hoursFor(startOfDay(t)).close)}` };
  const next = nextOpening(t);
  if (!next) return { open: false, text: 'Closed, no opening hours set' };
  const when = startOfDay(next) === startOfDay(t) ? '' : startOfDay(next) === addDays(startOfDay(t), 1) ? 'tomorrow ' : `${weekday(next)} `;
  return { open: false, text: `Closed, opens ${when}${time(next)}` };
}

/** A moment the clinic is closed, from now on, for the auto-reply tester. */
function closedMoment(t = now()) {
  for (let i = 0; i < 96; i++) {
    const x = t + i * 30 * MIN;
    if (!openAt(x)) return x;
  }
  return t;
}
/** A moment the clinic is open, from now on. */
function openMoment(t = now()) {
  if (openAt(t)) return t;
  return nextOpening(t) || t;
}

/** Code with comments and strings picked out, escaped. */
function codeHTML(src) {
  const re = /(\/\/[^\n]*)|('(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)/g;
  let out = '';
  let last = 0;
  for (const m of src.matchAll(re)) {
    out += esc(src.slice(last, m.index));
    out += m[1] ? `<span class="code__c">${esc(m[1])}</span>` : `<span class="code__s">${esc(m[2])}</span>`;
    last = m.index + m[0].length;
  }
  return raw(out + esc(src.slice(last)));
}

function snippets() {
  const wa = db().whatsapp;
  let path = '/webhooks/whatsapp';
  try {
    path = new URL(wa.webhookUrl).pathname || path;
  } catch {
    /* keep the default */
  }
  return {
    send: {
      label: 'Send a message',
      file: 'server · POST /api/whatsapp/send',
      code: [
        '// Runs on your server, so the access token never reaches the browser.',
        "app.post('/api/whatsapp/send', express.json(), async (req, res) => {",
        "  const { to, template, language = 'en', values = [] } = req.body;",
        `  const meta = await fetch('https://graph.facebook.com/v21.0/${wa.phoneId}/messages', {`,
        "    method: 'POST',",
        '    headers: {',
        '      Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,',
        "      'Content-Type': 'application/json',",
        '    },',
        '    body: JSON.stringify({',
        "      messaging_product: 'whatsapp',",
        '      to,',
        "      type: 'template',",
        '      template: {',
        '        name: template,',
        '        language: { code: language },',
        "        components: [{ type: 'body', parameters: values.map((text) => ({ type: 'text', text })) }],",
        '      },',
        '    }),',
        '  });',
        '  res.status(meta.status).json(await meta.json());',
        '});',
      ].join('\n'),
    },
    verify: {
      label: 'Verify the webhook',
      file: `server · GET ${path}`,
      code: [
        '// Meta calls this once, when you save the callback URL in the App Dashboard.',
        `// .env: WHATSAPP_VERIFY_TOKEN=${wa.verifyToken}`,
        `app.get('${path}', (req, res) => {`,
        '  const ok =',
        "    req.query['hub.mode'] === 'subscribe' &&",
        "    req.query['hub.verify_token'] === process.env.WHATSAPP_VERIFY_TOKEN;",
        "  if (ok) res.send(req.query['hub.challenge']);",
        '  else res.sendStatus(403);',
        '});',
      ].join('\n'),
    },
    receive: {
      label: 'Receive messages',
      file: `server · POST ${path}`,
      code: [
        '// Patient messages and delivery updates arrive here. Answer 200 straight away.',
        `app.post('${path}', express.json(), (req, res) => {`,
        '  for (const entry of req.body.entry ?? []) {',
        '    for (const { value } of entry.changes ?? []) {',
        '      for (const msg of value.messages ?? []) {',
        '        inbox.receive({ from: msg.from, text: msg.text?.body ?? msg.button?.text, at: msg.timestamp * 1000 });',
        '      }',
        '      for (const status of value.statuses ?? []) {',
        "        inbox.markStatus(status.id, status.status); // sent, delivered, read or failed",
        '      }',
        '    }',
        '  }',
        '  res.sendStatus(200);',
        '});',
      ].join('\n'),
    },
  };
}

export default {
  mount(root, params) {
    const valid = (s) => SECTIONS.some(([k]) => k === s);
    let section = valid(params.section) ? params.section : 'clinic';
    root.innerHTML = String(
      html`<div class="settings">
        <div class="stats set-pulse" data-anim data-region="pulse"></div>
        <nav class="subnav" data-anim data-region="subnav" aria-label="Settings sections"></nav>
        <div class="set-sec" data-anim data-region="sec"></div>
      </div>`,
    );
    const R = (name) => root.querySelector(`[data-region="${name}"]`);
    const slot = (name) => root.querySelector(`[data-slot="${name}"]`);

    // ---- Page frame ---------------------------------------------------------------
    function pulse() {
      const s = db();
      const t = now();
      const total = s.patients.length || 1;
      const opted = s.patients.filter((p) => p.consent === 'opted_in').length;
      const clins = s.team.filter((u) => u.access === 'Clinician').length;
      const invited = s.team.filter((u) => u.status === 'invited').length;
      const done = s.whatsapp.checklist.filter(Boolean).length;
      const open = openState(t);
      const tile = (k, body) => html`<a class="set-pulse__tile" href="#/settings/${k}">${body}</a>`;
      setHTML(R('pulse'), [
        tile(
          'team',
          html`<div class="stat">
            <div class="stat__label"><span class="stat__ico">${icon('users', 14)}</span>Team</div>
            <div class="stat__value tnum">${s.team.length}<small> people</small></div>
            <div class="stat__note">${plural(clins, 'clinician')}${invited ? ` · ${invited} invited` : ''}</div>
          </div>`,
        ),
        tile(
          'privacy',
          html`<div class="stat">
            <div class="stat__label"><span class="stat__ico is-green">${icon('wa', 14)}</span>Reachable on WhatsApp</div>
            <div class="stat__value tnum">${Math.round((opted / total) * 100)}<small>%</small></div>
            <div class="stat__note">${num(opted)} of ${num(s.patients.length)} patients opted in</div>
            <span class="stat__meter" aria-hidden="true"><i style="width:${((opted / total) * 100).toFixed(1)}%;--m:var(--wa)"></i></span>
          </div>`,
        ),
        tile(
          'clinic',
          html`<div class="stat">
            <div class="stat__label"><span class="stat__ico is-sky">${icon('clock', 14)}</span>Open a week</div>
            <div class="stat__value tnum">${hrs(weeklyOpenHours()).replace(' h', '')}<small> h</small></div>
            <div class="stat__note"><span class="open-dot ${open.open ? 'is-open' : ''}"></span>${open.text}</div>
          </div>`,
        ),
        tile(
          'whatsapp',
          html`<div class="stat">
            <div class="stat__label"><span class="stat__ico is-indigo">${icon('zap', 14)}</span>Go-live steps</div>
            <div class="stat__value tnum">${done}<small> of ${STEPS.length}</small></div>
            <div class="stat__note">${done === STEPS.length ? 'Ready for real patients' : `${STEPS.length - done} left before real patients`}</div>
            <span class="stat__meter" aria-hidden="true"><i style="width:${((done / STEPS.length) * 100).toFixed(1)}%;--m:var(--primary)"></i></span>
          </div>`,
        ),
      ]);
    }

    function nav() {
      const s = db();
      const label = SECTIONS.find(([k]) => k === section)[1];
      setHeader({ title: 'Settings', sub: `${label} · ${s.clinic.name}` });
      const ar = s.autoReplies;
      const autoOn = [ar.away.enabled, ar.greeting.enabled, ...ar.rules.map((r) => r.enabled)].filter(Boolean).length;
      const meta = {
        whatsapp: html`<span class="subnav__dot ${s.whatsapp.connected ? 'is-on' : ''}" title="${s.whatsapp.connected ? 'Connected' : 'Disconnected'}"></span>`,
        reminders: html`<span class="subnav__meta">${s.reminders.enabled ? 'On' : 'Off'}</span>`,
        'auto-replies': html`<span class="subnav__meta">${autoOn} on</span>`,
        team: html`<span class="subnav__meta">${s.team.length}</span>`,
      };
      setHTML(
        R('subnav'),
        html`<div class="subnav__list">${SECTIONS.map(
          ([k, l, ico]) =>
            html`<a href="#/settings/${k}" class="${k === section ? 'is-active' : ''}" ${k === section ? raw('aria-current="page"') : ''}>${icon(ico, 16)}<span class="grow">${l}</span>${meta[k] || ''}</a>`,
        )}</div>
        <p class="subnav__foot ${savedAt ? 'is-saved' : ''}" role="status">${icon('check', 14)}<span>${savedAt ? `Saved at ${time(savedAt)}` : 'Changes save as you make them'}</span></p>`,
      );
    }

    const head = (title, sub, extra = '') =>
      html`<div class="row wrap set-head"><div class="grow"><h2 class="set-head__title">${title}</h2><p class="set-head__sub">${sub}</p></div>${extra}</div>`;

    /** Save a change, then say so in the section list. */
    function save(fn) {
      savedAt = now();
      update(fn);
    }
    /** Show (or clear) a field's error; returns false so handlers can `return fieldError(...)`. */
    function fieldError(key, msg = '') {
      const el = root.querySelector(`[data-err="${key}"]`);
      if (el) setHTML(el, msg);
      root.querySelector(`[data-field="${key}"]`)?.setAttribute('aria-invalid', msg ? 'true' : 'false');
      return false;
    }

    // ---- Clinic -------------------------------------------------------------------
    function clinicSec() {
      const c = db().clinic;
      const wa = db().whatsapp;
      const open = openState();
      const field = (k, label, input, { full = false, hint = '' } = {}) =>
        html`<div class="field ${full ? 'full' : ''}"><label class="field__label" for="sc-${k}">${label}</label>${input}${hint ? html`<p class="field__hint">${hint}</p>` : ''}<p class="field__error" data-err="${k}"></p></div>`;
      const text = (k, type = 'text') => html`<input class="input" id="sc-${k}" name="${k}" type="${type}" value="${c[k]}" data-field="${k}" data-change="set-clinic" data-k="${k}" />`;
      return html`${head('Clinic', 'Details used in bookings, reminders and your WhatsApp profile.')}
        <div class="set-split">
          <section class="card">
            <header class="card__head"><div class="grow"><h2 class="card__title">Clinic details</h2><p class="card__sub">Each field saves when you leave it.</p></div></header>
            <div class="card__body form">
              <div class="form-grid">
                ${field('name', 'Clinic name', text('name'), { full: true, hint: 'Used in templates and broadcasts that name the clinic.' })}
                ${field('phone', 'Front desk phone', text('phone', 'tel'), { hint: 'On your WhatsApp profile.' })}
                ${field('email', 'Email', text('email', 'email'), { hint: 'On your WhatsApp profile.' })}
                ${field('address', 'Address', text('address'), { full: true, hint: 'On your WhatsApp profile.' })}
                ${field(
                  'timezone',
                  'Time zone',
                  html`<select class="select" id="sc-timezone" name="timezone" data-change="set-clinic" data-k="timezone">${ZONES.map(([k, l]) => html`<option value="${k}" ${selected(c.timezone === k)}>${l}</option>`)}</select>`,
                  { hint: LIVE ? 'Bookings are checked against opening hours in this time zone.' : '' },
                )}
                ${field(
                  'slotMins',
                  'Booking slot length',
                  html`<select class="select" id="sc-slotMins" name="slotMins" data-change="set-clinic" data-k="slotMins">${[10, 15, 20, 30].map((m) => html`<option value="${m}" ${selected(c.slotMins === m)}>${m} minutes</option>`)}</select>`,
                  { hint: 'New bookings snap to this grid in the schedule.' },
                )}
              </div>
            </div>
          </section>
          <aside class="card wa-profile">
            <header class="card__head"><div class="grow"><h2 class="card__title">What patients see</h2><p class="card__sub">Your WhatsApp business profile.</p></div></header>
            <div class="wa-profile__body">
              <span class="wa-profile__av">${icon('stethoscope', 26)}</span>
              <div class="wa-profile__name">${wa.displayName}${wa.verified ? html`<span class="wa-profile__tick" title="Verified business">${icon('verified', 16)}</span>` : ''}</div>
              <div class="muted small">Business account · Medical &amp; health</div>
              <span class="wa-profile__open ${open.open ? 'is-open' : ''}"><i></i>${open.text}</span>
              <ul class="wa-profile__facts">
                <li>${icon('pin', 15)}<span>${c.address || 'No address yet'}</span></li>
                <li>${icon('clock', 15)}<span>${hoursSummary(c.hours)}</span></li>
                <li>${icon('phone', 15)}<span>${c.phone || 'No phone yet'}</span></li>
                <li>${icon('mail', 15)}<span>${c.email || 'No email yet'}</span></li>
              </ul>
            </div>
          </aside>
        </div>
        ${hoursCard()}`;
    }

    function hoursCard() {
      const c = db().clinic;
      const pos = (m) => (((Math.min(DAY_TO, Math.max(DAY_FROM, m)) - DAY_FROM) / (DAY_TO - DAY_FROM)) * 100).toFixed(2);
      const marks = [8, 12, 16, 20];
      return html`<section class="card">
        <header class="card__head">
          <span class="card__icon is-sky">${icon('clock', 16)}</span>
          <div class="grow"><h2 class="card__title">Opening hours</h2><p class="card__sub">The schedule, reminders and the away message all follow these hours.</p></div>
          <span class="set-total">Open <b class="tnum">${hrs(weeklyOpenHours())}</b> a week</span>
        </header>
        <div class="ohours" role="list">
          ${ORDER.map((i) => {
            const h = c.hours[i];
            const o = mins(h.open);
            const cl = mins(h.close);
            const lunch = !h.closed && o < 12 * 60 + 30 && cl > 13 * 60 + 30;
            const len = h.closed ? 0 : (cl - o) / 60;
            return html`<div class="ohours__row ${h.closed ? 'is-closed' : ''}" role="listitem">
              <span class="ohours__day">${DAY_NAMES[i]}</span>
              ${sw(`data-change="set-day-open" data-i="${i}"`, !h.closed, `Open on ${DAY_NAMES[i]}`)}
              <span class="ohours__times">
                <input class="input input--sm" type="time" name="open${i}" value="${h.open}" ${h.closed ? 'disabled' : ''} data-change="set-day-time" data-i="${i}" data-k="open" data-field="day${i}" aria-label="${DAY_NAMES[i]} opens" />
                <span class="muted">–</span>
                <input class="input input--sm" type="time" name="close${i}" value="${h.close}" ${h.closed ? 'disabled' : ''} data-change="set-day-time" data-i="${i}" data-k="close" aria-label="${DAY_NAMES[i]} closes" />
              </span>
              <span class="ohours__line" aria-hidden="true">${marks.map((m) => html`<i class="ohours__mark" style="left:${pos(m * 60)}%"></i>`)}${
                h.closed
                  ? ''
                  : lunch
                    ? html`<b style="left:${pos(o)}%;width:${(pos(12 * 60 + 30) - pos(o)).toFixed(2)}%"></b><b style="left:${pos(13 * 60 + 30)}%;width:${(pos(cl) - pos(13 * 60 + 30)).toFixed(2)}%"></b>`
                    : html`<b style="left:${pos(o)}%;width:${(pos(cl) - pos(o)).toFixed(2)}%"></b>`
              }</span>
              <span class="ohours__len tnum">${h.closed ? 'Closed' : hrs(len)}</span>
              <p class="field__error ohours__err" data-err="day${i}"></p>
            </div>`;
          })}
          <div class="ohours__scale" aria-hidden="true"><span></span><span></span><span></span><span class="ohours__axis">${marks.map((m) => html`<i style="left:${pos(m * 60)}%">${m === 12 ? '12 PM' : m < 12 ? `${m} AM` : `${m - 12} PM`}</i>`)}</span><span></span></div>
        </div>
        <div class="card__foot row wrap">
          <span class="grow muted small">Lunch, 12:30–1:30 PM, stays free in the schedule on days open across it.</span>
          <button type="button" class="btn btn--sm" data-action="set-copy-hours">${icon('copy', 14)} Copy Monday to Tue–Fri</button>
        </div>
      </section>`;
    }

    // ---- WhatsApp -----------------------------------------------------------------
    function setupList() {
      const checks = setupChecks(db());
      const bad = checks.filter(([ok]) => !ok).length;
      return html`<div class="setup-check" role="status">
        <p class="strong">${bad ? `${plural(bad, 'thing')} to fix before going live` : `All ${checks.length} checks pass`}</p>
        <ul class="checklist">${checks.map(
          ([ok, pass, fix, go]) =>
            html`<li class="${ok ? 'is-ok' : 'is-bad'}"><span class="checklist__ico">${icon(ok ? 'check' : 'x', 12)}</span><span class="grow">${ok ? pass : fix}</span>${
              ok ? '' : go.href ? html`<a class="btn btn--xs" href="${go.href}">Fix</a>` : html`<button type="button" class="btn btn--xs" data-action="${go.action || 'set-check-go'}" data-sel="${go.sel || ''}">${go.label || 'Fix'}</button>`
            }</li>`,
        )}</ul>
        <p class="small muted">A real test message needs the server (it comes with sending through the WhatsApp Cloud API).</p>
      </div>`;
    }
    function whatsappSec() {
      const wa = db().whatsapp;
      const done = wa.checklist.filter(Boolean).length;
      const snips = snippets();
      const snip = snips[codeTab] || snips.send;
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
                <div class="row wrap"><button type="button" class="btn" data-action="set-wa-check" aria-expanded="${String(setupShown)}">${icon('check', 15)} Check setup</button><button type="button" class="btn btn--danger" data-action="set-wa-off">${icon('x', 15)} Disconnect</button></div>`
              : html`<div class="row wrap"><p class="grow muted">No number connected. Patients can't reach you on WhatsApp until you connect one.</p><button type="button" class="btn btn--wa" data-action="set-wa-on">${icon('link', 15)} Connect a number</button><button type="button" class="btn" data-action="set-wa-check" aria-expanded="${String(setupShown)}">${icon('check', 15)} Check setup</button></div>`}
            ${setupShown ? setupList() : ''}
          </div>
        </section>
        <section class="card">
          <header class="card__head"><span class="card__icon">${icon('link', 16)}</span><div class="grow"><h2 class="card__title">Webhook</h2><p class="card__sub">Where Meta sends incoming messages and delivery updates. Saves when you leave a field.</p></div></header>
          <div class="card__body form">
            <div class="form-grid">
              <div class="field">
                <label class="field__label" for="wh-url">Callback URL</label>
                <span class="ingroup"><input class="input mono" id="wh-url" name="webhookUrl" value="${wa.webhookUrl}" data-field="webhookUrl" data-change="set-wh" data-k="webhookUrl" /><button type="button" class="btn btn--ghost btn--icon btn--sm" data-action="set-copy-field" data-field="webhookUrl" aria-label="Copy callback URL">${icon('copy', 14)}</button></span>
                <p class="field__hint">Paste it into Meta's App Dashboard, under WhatsApp › Configuration.</p>
                <p class="field__error" data-err="webhookUrl"></p>
              </div>
              <div class="field">
                <label class="field__label" for="wh-token">Verify token</label>
                <span class="ingroup"><input class="input mono" id="wh-token" name="verifyToken" value="${wa.verifyToken}" data-field="verifyToken" data-change="set-wh" data-k="verifyToken" /><button type="button" class="btn btn--ghost btn--icon btn--sm" data-action="set-copy-field" data-field="verifyToken" aria-label="Copy verify token">${icon('copy', 14)}</button><button type="button" class="btn btn--ghost btn--sm" data-action="set-token">${icon('refresh', 14)} New</button></span>
                <p class="field__hint">Any phrase you choose. Meta sends it back once to check the URL is yours.</p>
                <p class="field__error" data-err="verifyToken"></p>
              </div>
            </div>
            <div class="field"><span class="field__label">Subscribed fields</span><div class="chips">${FIELDS.map(
              (f) => html`<label class="chip chip--check ${wa.fields.includes(f) ? 'is-on' : ''}"><input type="checkbox" class="sr-only" name="fields" value="${f}" data-change="set-wh-field" ${checked(wa.fields.includes(f))} />${icon(wa.fields.includes(f) ? 'check' : 'plus', 13)}<span class="mono">${f}</span></label>`,
            )}</div>${wa.fields.includes('messages') ? '' : html`<p class="field__hint is-warn">${icon('alert', 13)} Without messages, patient replies never reach the inbox.</p>`}</div>
          </div>
        </section>
        <section class="card">
          <header class="card__head"><span class="card__icon">${icon('zap', 16)}</span><div class="grow"><h2 class="card__title">Go live</h2><p class="card__sub">${done} of ${STEPS.length} done. Until then this app runs on demo data in this browser.</p></div></header>
          <div class="setting"><div class="setting__text"><div class="setting__title">Demo patients</div><div class="setting__desc">While the app runs on demo data, patients answer what you send and someone new writes in every minute or two. Their messages get your auto-replies.</div></div>${sw('data-change="set-sim"', wa.simulate !== false, 'Demo patients')}</div>
          <div class="golive__meter" aria-hidden="true"><i style="width:${((done / STEPS.length) * 100).toFixed(1)}%"></i></div>
          <div class="steps">${STEPS.map(
            ([title, desc], i) => html`<label class="step ${wa.checklist[i] ? 'is-done' : ''}"><input type="checkbox" class="checkbox" data-change="set-step" data-i="${i}" ${checked(wa.checklist[i])} /><div><div class="step__title">${title}</div><div class="step__desc">${desc}</div></div></label>`,
          )}</div>
          <div class="code">
            <div class="code__bar">
              <div class="seg seg--sm seg--scroll code__tabs" role="tablist" aria-label="Code for your developer">${Object.entries(snips).map(
                ([k, v]) => html`<button type="button" class="seg__btn ${k === codeTab ? 'is-active' : ''}" role="tab" aria-selected="${String(k === codeTab)}" data-action="set-code" data-v="${k}">${v.label}</button>`,
              )}</div>
              <span class="grow"></span>
              <button type="button" class="btn btn--sm btn--ghost code__copy" data-action="set-code-copy">${icon('copy', 14)} Copy</button>
            </div>
            <p class="code__file">${snip.file}</p>
            <pre class="code__pre" tabindex="0" aria-label="${snip.label} code"><code>${codeHTML(snip.code)}</code></pre>
            <p class="code__note">${icon('lock', 13)} For your developer. Your IDs are filled in; keep the access token on the server.</p>
          </div>
        </section>`;
    }

    // ---- Reminders ----------------------------------------------------------------
    function reminderTemplate() {
      const s = db();
      const tpls = s.templates.filter((t) => t.status === 'approved' && t.category === 'utility' && t.name !== 'missed_appointment');
      return { tpls, tpl: templateById(s.reminders.templateId) || tpls[0] || null };
    }

    function ruler() {
      const r = db().reminders;
      const stops = [...RULER, 0];
      const at = (h) => ((stops.indexOf(h) / (stops.length - 1)) * 100).toFixed(2);
      const first = r.first;
      const nudge = r.nudge?.enabled ? r.nudge.hours : null;
      const label = (h) => (h === 0 ? 'Visit' : h >= 24 ? html`<span class="is-long">${hoursLabel(h)}</span><span class="is-short">${h / 24}d</span>` : `${h} h`);
      return html`<div class="rruler ${r.enabled ? '' : 'is-off'}" aria-hidden="true">
        <div class="rruler__track">
          <span class="rruler__span" style="left:${at(first)}%;right:0"></span>
          ${stops.map((h) => html`<span class="rruler__stop ${h === first || h === nudge ? 'is-on' : ''}" style="left:${at(h)}%"><i></i><em>${label(h)}</em></span>`)}
          <span class="rruler__pin is-first" style="left:${at(first)}%">1</span>
          ${nudge ? html`<span class="rruler__pin is-nudge" style="left:${at(nudge)}%">2</span>` : ''}
          <span class="rruler__visit" style="left:100%">${icon('calendar', 13)}</span>
        </div>
      </div>`;
    }

    function remindersSec() {
      const s = db();
      const r = s.reminders;
      const { tpls, tpl } = reminderTemplate();
      const missed = missedTemplate();
      const off = r.enabled ? '' : 'disabled';
      return html`${head('Reminders', 'When WhatsApp reminders go out before a visit, and what patients can tap.')}
        <div class="set-split set-split--preview">
          <section class="card rem">
            <div class="setting"><div class="setting__text"><div class="setting__title">Send appointment reminders</div><div class="setting__desc">Only to patients who opted in to WhatsApp.</div></div>${sw('data-change="set-rem-on"', r.enabled, 'Send appointment reminders')}</div>
            ${ruler()}
            <div class="rem__group ${r.enabled ? '' : 'is-off'}">
              <div class="rem__head"><span class="rem__num is-first">1</span><div class="grow"><div class="setting__title">First reminder</div><div class="setting__desc">The ${tpl ? html`<span class="mono">${tpl.name}</span>` : 'reminder'} template, with the visit's date, time and clinician.</div></div></div>
              <div class="rem__row"><span class="rem__label">Send it</span><div class="seg seg--sm" role="group" aria-label="When the first reminder goes out">${FIRST.map(
                (h) => html`<button type="button" class="seg__btn ${r.first === h ? 'is-active' : ''}" data-action="set-rem-first" data-h="${h}" aria-pressed="${String(r.first === h)}" ${off}>${hoursLabel(h)}</button>`,
              )}</div><span class="muted small">before the visit</span></div>
              ${r.first >= 24
                ? html`<div class="rem__row"><span class="rem__label">At</span><input class="input input--sm rem__time" type="time" value="${r.sendAt}" data-change="set-rem-time" aria-label="Send time" ${off} /><span class="muted small">on the day it goes out</span></div>`
                : ''}
              <div class="rem__row"><span class="rem__label">Template</span><select class="select select--sm select--auto" data-change="set-rem-tpl" aria-label="Reminder template" ${off}>${tpls.map(
                (x) => html`<option value="${x.id}" ${selected(x.id === tpl?.id)}>${x.name}</option>`,
              )}</select></div>
            </div>
            <div class="rem__group ${r.enabled && r.nudge.enabled ? '' : 'is-off'}">
              <div class="rem__head"><span class="rem__num is-nudge">2</span><div class="grow"><div class="setting__title">Second reminder</div><div class="setting__desc">A nudge on the day, only to patients who haven't confirmed yet.</div></div>${sw(`data-change="set-rem-nudge" ${off}`, r.nudge.enabled, 'Send a second reminder')}</div>
              <div class="rem__row"><span class="rem__label">Send it</span><div class="seg seg--sm" role="group" aria-label="When the second reminder goes out">${NUDGE.map(
                (h) => html`<button type="button" class="seg__btn ${r.nudge.hours === h ? 'is-active' : ''}" data-action="set-rem-nudge-h" data-h="${h}" aria-pressed="${String(r.nudge.hours === h)}" ${r.enabled && r.nudge.enabled ? '' : 'disabled'}>${h} h</button>`,
              )}</div><span class="muted small">before the visit</span></div>
            </div>
            <div class="setting"><div class="setting__text"><div class="setting__title">Confirm and Reschedule buttons</div><div class="setting__desc">Confirm turns the visit green in the schedule. Reschedule opens a chat in the inbox.</div></div>${sw(`data-change="set-rem-confirm" ${off}`, r.askConfirm, 'Confirm and Reschedule buttons')}</div>
            <div class="setting"><div class="setting__text"><div class="setting__title">Missed-appointment message</div><div class="setting__desc">${
              missed ? html`Sends <span class="mono">missed_appointment</span> with a Rebook button a few seconds after a visit is marked as a no-show, so Undo still stops it.` : 'Needs an approved missed_appointment template.'
            }</div></div>${sw(`data-change="set-rem-missed" ${missed ? '' : 'disabled'}`, r.missed.enabled && !!missed, 'Missed-appointment message')}</div>
          </section>
          <div class="col set-aside">
            <section class="card"><header class="card__head"><div class="grow"><h2 class="card__title">Preview</h2><p class="card__sub">What the patient sees on their phone.</p></div></header><div class="card__body">${remPreview(tpl, missed)}</div></section>
            ${remStats()}
          </div>
        </div>`;
    }

    function remPreview(tpl, missed) {
      const s = db();
      const r = s.reminders;
      const t = now();
      if (!tpl) return html`<p class="muted small">No approved utility template to send.</p>`;
      const sample =
        s.appointments.find((a) => a.start > t + 2 * DAY && a.status === 'booked' && patient(a.patientId)?.consent === 'opted_in') ||
        s.appointments.find((a) => a.start > t && patient(a.patientId)?.consent === 'opted_in');
      const p = sample ? patient(sample.patientId) : null;
      const start = sample?.start || atTime(addDays(startOfDay(t), 3), 10, 30);
      const sendAt = parseHHMM(r.sendAt || '11:00');
      const firstAt = r.first >= 24 ? atTime(addDays(startOfDay(start), -r.first / 24), sendAt.h, sendAt.m) : start - r.first * HOUR;
      const shown = r.askConfirm ? tpl : { ...tpl, buttons: [] };
      const chip = (text) => html`<span class="wa-screen__day">${text}</span>`;
      const msgs = [
        chip(`${beforeLabel(r.first)} · ${time(firstAt)}`),
        waMessage(shown, templateVars(tpl, p, sample), { at: firstAt }),
      ];
      if (r.askConfirm) {
        msgs.push(html`<div class="wa-me"><div class="wa-bubble">Confirm<div class="wa-bubble__time">${time(firstAt + 14 * MIN)} ${ticks('read')}</div></div></div>`);
        msgs.push(html`<p class="wa-note">${icon('check', 13)} The visit turns green in the schedule</p>`);
      }
      if (r.nudge.enabled) msgs.push(chip(`${r.nudge.hours} ${r.nudge.hours === 1 ? 'hour' : 'hours'} before · only if not confirmed`));
      if (r.missed.enabled && missed) {
        msgs.push(chip('After a no-show'));
        msgs.push(waMessage(missed, templateVars(missed, p, sample), { at: start + 40 * MIN }));
      }
      return waScreen(msgs, '', { day: '' });
    }

    function remStats() {
      const s = db();
      const t = now();
      const recent = s.appointments.filter((a) => a.reminder && a.reminder.sentAt <= t && t - a.reminder.sentAt < 28 * DAY);
      const count = (states) => recent.filter((a) => states.includes(a.reminder.state)).length;
      const sent = recent.length;
      const confirmed = count(['confirmed']);
      const rows = [
        ['Delivered', count(['delivered', 'read', 'confirmed', 'reschedule']), 'var(--sky)'],
        ['Read', count(['read', 'confirmed', 'reschedule']), 'var(--violet)'],
        ['Confirmed', confirmed, 'var(--wa)'],
        ['Asked to reschedule', count(['reschedule']), 'var(--violet)'],
        ['Not delivered', count(['failed']), 'var(--red)'],
      ];
      const waiting = nudgeable(startOfDay(t)).length;
      const canNudge = s.reminders.enabled && s.reminders.nudge.enabled && waiting > 0;
      return html`<section class="card">
        <header class="card__head"><div class="grow"><h2 class="card__title">Last 4 weeks</h2><p class="card__sub">${num(sent)} reminders sent</p></div></header>
        <div class="card__body col" style="gap:14px">
          <div class="rem-big"><span class="rem-big__value tnum">${pct(sent ? confirmed / sent : 0)}</span><span class="muted">of reminders confirmed</span></div>
          <div class="rem-rows">${rows.map(
            ([l, v, c]) => html`<div class="rem-rows__row"><span>${l}</span><span class="rtrack"><i style="width:${sent ? ((v / sent) * 100).toFixed(1) : 0}%;--c:${c}"></i></span><b class="tnum">${num(v)}</b></div>`,
          )}</div>
        </div>
        <div class="card__foot rem-today">
          <span class="grow small">${
            waiting
              ? html`<b class="tnum">${waiting}</b> ${waiting === 1 ? "of today's visits hasn't" : "of today's visits haven't"} confirmed yet.`
              : 'Nobody left to nudge today.'
          }</span>
          <button type="button" class="btn btn--sm btn--wa" data-action="set-nudge-now" ${canNudge ? '' : 'disabled'} title="${s.reminders.nudge.enabled ? '' : 'Turn on the second reminder first'}">${icon('send', 14)} Nudge now</button>
        </div>
      </section>`;
    }

    // ---- Auto-replies -------------------------------------------------------------
    function autoCard(k) {
      const a = db().autoReplies[k];
      const isAway = k === 'away';
      return html`<section class="card auto">
        <div class="setting"><div class="setting__text"><div class="setting__title">${isAway ? 'Away message' : 'Greeting'}</div><div class="setting__desc">${
          isAway ? 'Goes out when someone writes outside opening hours.' : "Answers someone's first message, so they know it arrived."
        }</div></div>${sw(`data-change="set-ar-on" data-k="${k}"`, a.enabled, isAway ? 'Away message' : 'Greeting')}</div>
        <div class="auto__body ${a.enabled ? '' : 'is-off'}">
          <label class="field__label" for="ar-${k}">Message</label>
          <textarea class="textarea" id="ar-${k}" name="ar-${k}" rows="3" maxlength="${AUTO_MAX}" data-field="ar-${k}" data-input="set-ar-type" data-change="set-ar-text" data-k="${k}">${a.text}</textarea>
          <p class="auto__count small muted" data-slot="count-${k}">${AUTO_MAX - a.text.length} characters left</p>
          <p class="field__error" data-err="ar-${k}"></p>
          <div data-slot="prev-${k}">${autoPreview(k, a.text)}</div>
        </div>
        ${isAway ? html`<p class="card__foot small muted auto__hours">${icon('clock', 13)}<span>Your hours: ${hoursSummary()}. <a href="#/settings/clinic">Change</a></span></p>` : ''}
      </section>`;
    }

    function autoPreview(k, text) {
      const t = now();
      const at = k === 'away' ? closedMoment(t) : openMoment(t);
      const ask = k === 'away' ? 'Hi, can I book for tomorrow morning?' : 'Hello, is this the clinic?';
      return html`<div class="wa-preview auto__chat">
        <div class="wa-me"><div class="wa-bubble">${ask}<div class="wa-bubble__time">${time(at)}</div></div></div>
        <div class="wa-auto"><div class="wa-bubble"><b class="wa-auto__tag">${icon('zap', 11)} Automatic reply</b>${text.trim() || html`<span class="muted">Nothing to send yet</span>`}<div class="wa-bubble__time">${time(at)}</div></div></div>
      </div>`;
    }

    function tryResult() {
      const t = now();
      const at = tryWhen === 'closed' ? closedMoment(t) : openMoment(t);
      const out = tryText.trim() ? autoRepliesFor(tryText, { at, firstContact: tryFirst }) : [];
      const kind = { keyword: 'Keyword reply', away: 'Away message', greeting: 'Greeting' };
      if (!tryText.trim()) return html`<p class="muted small">Type a message to see what goes back.</p>`;
      if (isOptOut(tryText))
        return html`<p class="try__none">${icon('shield', 15)}<span>${tryText.trim().toUpperCase()} is an opt-out keyword: the patient is marked as opted out and nothing goes back.</span></p>`;
      if (!out.length) return html`<p class="try__none">${icon('users', 15)}<span>Nothing goes out on its own. It waits in the inbox for a teammate.</span></p>`;
      return html`<ol class="try__list">${out.map(
        (o) => html`<li><span class="try__kind">${kind[o.kind]}${o.rule ? html` · <span class="kw">${o.rule.keyword}</span>` : ''}</span><span class="try__text">${o.text}</span></li>`,
      )}</ol>`;
    }

    function autoRepliesSec() {
      const a = db().autoReplies;
      return html`${head('Auto-replies', 'What patients get back when nobody can answer yet.')}
        <div class="set-two">${autoCard('away')}${autoCard('greeting')}</div>
        <section class="card">
          <header class="card__head"><span class="card__icon">${icon('zap', 16)}</span><div class="grow"><h2 class="card__title">Keyword replies</h2><p class="card__sub">Answer common questions when a message contains a word.</p></div></header>
          <div>${a.rules.map(
            (r) => html`<div class="rule">${sw(`data-change="set-rule-toggle" data-id="${r.id}"`, r.enabled, `Answer ${r.keyword}`)}<span><span class="kw">${r.keyword}</span></span><span class="small">${r.reply}</span><button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="set-rule-del" data-id="${r.id}" aria-label="Delete the ${r.keyword} reply">${icon('trash', 14)}</button></div>`,
          )}</div>
          <form class="card__foot" id="set-rule-new" data-submit="set-rule-add" novalidate><div class="row wrap"><input class="input input--sm" name="kw" placeholder="Keyword" style="width:150px" aria-label="Keyword" /><input class="input input--sm" name="reply" placeholder="Reply text" style="flex:1;min-width:200px" aria-label="Reply text" /><button type="submit" class="btn btn--sm">${icon('plus', 14)} Add reply</button></div></form>
        </section>
        <section class="card try">
          <header class="card__head"><span class="card__icon is-green">${icon('reply', 16)}</span><div class="grow"><h2 class="card__title">Try a message</h2><p class="card__sub">See what goes back automatically, using the replies and hours above.</p></div></header>
          <div class="card__body col" style="gap:12px">
            <div class="try__ask">
              <input class="input" name="try-text" value="${tryText}" placeholder="A patient writes…" data-input="set-try" aria-label="A patient writes" />
              <div class="seg seg--sm" role="group" aria-label="When it arrives">${[
                ['open', 'While open'],
                ['closed', 'After hours'],
              ].map(([k, l]) => html`<button type="button" class="seg__btn ${tryWhen === k ? 'is-active' : ''}" data-action="set-try-when" data-v="${k}" aria-pressed="${String(tryWhen === k)}">${l}</button>`)}</div>
              <label class="check-row small"><input type="checkbox" class="checkbox" name="try-first" data-change="set-try-first" ${checked(tryFirst)} /> First message from them</label>
            </div>
            <div data-slot="try">${tryResult()}</div>
          </div>
        </section>
        <section class="card">
          <header class="card__head"><span class="card__icon is-sky">${icon('note', 16)}</span><div class="grow"><h2 class="card__title">Saved replies</h2><p class="card__sub">One-click answers in the inbox composer.</p></div></header>
          <div>${db().savedReplies.map(
            (r) => html`<div class="rule rule--saved"><span class="strong small">${r.title}</span><span class="small muted">${r.text}</span><button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="set-saved-del" data-id="${r.id}" aria-label="Delete ${r.title}">${icon('trash', 14)}</button></div>`,
          )}</div>
          <form class="card__foot" id="set-saved-new" data-submit="set-saved-add" novalidate><div class="row wrap"><input class="input input--sm" name="title" placeholder="Title" style="width:150px" aria-label="Title" /><input class="input input--sm" name="text" placeholder="Reply text" style="flex:1;min-width:200px" aria-label="Reply text" /><button type="submit" class="btn btn--sm">${icon('plus', 14)} Add reply</button></div></form>
        </section>`;
    }

    // ---- Team ---------------------------------------------------------------------
    function seenBy() {
      const t = now();
      const out = new Map();
      for (const a of db().appointments) if (a.status === 'done' && a.start <= t && t - a.start < 28 * DAY) out.set(a.clinicianId, (out.get(a.clinicianId) || 0) + 1);
      return out;
    }
    const daysText = (days) => {
      const set = ORDER.filter((d) => days.includes(d));
      if (!set.length) return 'No days';
      const runs = [];
      for (const d of set) {
        const last = runs[runs.length - 1];
        if (last && ORDER.indexOf(d) === ORDER.indexOf(last[last.length - 1]) + 1) last.push(d);
        else runs.push([d]);
      }
      return runs.map((r) => (r.length > 2 ? `${DAY_SHORT[r[0]]}–${DAY_SHORT[r[r.length - 1]]}` : r.map((d) => DAY_SHORT[d]).join(', '))).join(', ');
    };

    function teamSec() {
      const s = db();
      const myId = me().id;
      const seen = seenBy();
      const staffList = s.team.filter((u) => u.access !== 'Clinician');
      const clinList = s.team.filter((u) => u.access === 'Clinician');
      const list = peopleView === 'staff' ? staffList : peopleView === 'clinicians' ? clinList : s.team;
      const tone = { Admin: 'indigo', Member: 'gray', Clinician: 'violet' };
      return html`${head('Team', 'Everyone who uses WhatsappPlus, and where clinicians see patients.', html`<button type="button" class="btn btn--primary" data-action="set-invite">${icon('userPlus', 16)} Invite teammate</button>`)}
        <section class="card">
          <header class="card__head people__head">
            <div class="grow"><h2 class="card__title">People</h2><p class="card__sub">${plural(s.team.length, 'person', 'people')} · ${plural(clinList.length, 'clinician')} see patients</p></div>
            <div class="seg seg--sm" role="group" aria-label="Show">${[
              ['all', 'Everyone', s.team.length],
              ['staff', 'Front desk & admin', staffList.length],
              ['clinicians', 'Clinicians', clinList.length],
            ].map(([k, l, n]) => html`<button type="button" class="seg__btn ${peopleView === k ? 'is-active' : ''}" data-action="set-people" data-v="${k}" aria-pressed="${String(peopleView === k)}">${l}<span class="seg__count">${n}</span></button>`)}</div>
          </header>
          <ul class="people">${list.map((u) => {
            const c = u.clinicianId ? clinician(u.clinicianId) : null;
            return html`<li class="person">
              ${avatar(u.name, '', u.id)}
              <div class="person__who"><span class="strong">${u.name}${u.id === myId ? html` <span class="person__you">You</span>` : ''}</span><span class="muted small">${u.role} · ${u.email}</span></div>
              <span class="person__access">${pill(u.access, tone[u.access] || 'gray')}${u.status === 'invited' ? pill('Invited', 'amber', { dot: true }) : ''}</span>
              <span class="person__where small">${c ? html`${icon('door', 14)}<span>${c.room} · ${daysText(c.days)}</span>` : html`<span class="muted">${icon('building', 14)} Front desk</span>`}</span>
              <span class="person__seen small tnum">${c ? html`<b>${num(seen.get(c.id) || 0)}</b> seen` : html`<span class="muted">—</span>`}</span>
              <button type="button" class="btn btn--xs btn--ghost btn--icon" data-action="set-person" data-id="${u.id}" aria-label="Options for ${u.name}">${icon('more', 16)}</button>
            </li>`;
          })}</ul>
          <p class="card__foot small muted">${icon('calendar', 13)} Seen counts are visits marked as seen in the last 4 weeks. A clinician's days and room set their columns in the schedule.</p>
        </section>`;
    }

    function editPerson(id) {
      const u = db().team.find((x) => x.id === id);
      if (!u) return;
      const c = u.clinicianId ? clinician(u.clinicianId) : null;
      const mine = u.id === me().id;
      const m = openModal({
        title: `Edit ${u.name}`,
        sub: c ? 'Their room and working days show up in the schedule straight away.' : 'Access decides who can change settings.',
        size: 'sm',
        body: html`<form class="form" id="person-form" data-submit="person-save" novalidate>
          <div class="field"><label class="field__label" for="pf-name">Name</label><input class="input" id="pf-name" name="name" value="${u.name}" /></div>
          <div class="field"><label class="field__label" for="pf-role">${c ? 'Specialty' : 'Role'}</label><input class="input" id="pf-role" name="role" value="${u.role}" /></div>
          ${c
            ? html`<div class="field"><label class="field__label" for="pf-room">Room</label><input class="input" id="pf-room" name="room" value="${c.room}" /><p class="field__hint">Where patients go when they are called in.</p></div>
                <fieldset class="field"><legend class="field__label">Works on</legend><div class="chips">${ORDER.map(
                  (d) => html`<label class="chip chip--check ${c.days.includes(d) ? 'is-on' : ''}"><input type="checkbox" class="sr-only" name="days" value="${d}" ${checked(c.days.includes(d))} data-change="person-day" />${DAY_SHORT[d]}</label>`,
                )}</div><p class="field__hint">Days the clinic is closed stay closed.</p></fieldset>`
            : html`<div class="field"><label class="field__label" for="pf-access">Access</label><select class="select" id="pf-access" name="access" ${mine ? 'disabled' : ''}>${['Admin', 'Member'].map(
                (a) => html`<option ${selected(u.access === a)}>${a}</option>`,
              )}</select><p class="field__hint">${mine ? 'Ask another admin to change your own access.' : 'Admins can change settings and the team. Members can use everything else.'}</p></div>`}
          <p class="field__error" data-slot="error"></p>
        </form>`,
        foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="submit" form="person-form" class="btn btn--primary">${icon('check', 15)} Save</button>`,
        handlers: {
          change: {
            'person-day': (el) => el.closest('.chip').classList.toggle('is-on', el.checked),
          },
          submit: {
            'person-save': () => {
              const F = form.elements;
              const err = (msg) => setHTML(m.el.querySelector('[data-slot="error"]'), msg);
              const name = F.name.value.trim();
              if (!name) return err('Add their name.');
              const days = c ? [...form.querySelectorAll('input[name="days"]:checked')].map((i) => Number(i.value)) : null;
              if (c && !days.length) return err('Pick at least one working day.');
              if (c && !F.room.value.trim()) return err('Add the room they see patients in.');
              if (!c && !mine && F.access.value !== 'Admin' && u.access === 'Admin' && db().team.filter((x) => x.access === 'Admin' && x.status === 'active').length < 2)
                return err('Keep at least one admin on the team.');
              save((s) => {
                const x = s.team.find((v) => v.id === id);
                x.name = name;
                x.role = F.role.value.trim() || x.role;
                if (!c && !mine) x.access = F.access.value;
                if (c) {
                  const cl = s.clinicians.find((v) => v.id === c.id);
                  Object.assign(cl, { name, role: x.role, room: F.room.value.trim(), days: days.sort((a, b) => a - b) });
                }
              });
              m.close();
              toast(`${name} updated`);
            },
          },
        },
      });
      const form = m.el.querySelector('#person-form');
    }

    // ---- Privacy ------------------------------------------------------------------
    function cleanupNote(p) {
      const lc = p.lastCleanup;
      if (!lc) return '';
      const text =
        lc.months !== p.retentionMonths
          ? 'The new setting applies at the next clean-up, the next time the app opens.'
          : `Last clean-up: ${dayLabel(lc.at, now())} at ${time(lc.at)}. ${lc.removed ? `Removed ${plural(lc.removed, 'message')}.` : 'Nothing was old enough to remove.'}`;
      return html`<div class="setting__desc" data-slot="cleanup">${text}</div>`;
    }
    function privacySec() {
      const s = db();
      const p = s.privacy;
      const total = s.patients.length || 1;
      const counts = Object.fromEntries(Object.keys(CONSENT).map((k) => [k, s.patients.filter((x) => x.consent === k).length]));
      const color = { opted_in: 'var(--wa)', pending: 'var(--amber)', opted_out: 'var(--faint)' };
      return html`${head('Privacy', 'Consent, what WhatsApp may carry, and how long chats stay.')}
        <div class="set-split">
          <section class="card">
            <header class="card__head"><span class="card__icon">${icon('shield', 16)}</span><h2 class="card__title grow">WhatsApp rules</h2></header>
            <div class="setting"><div class="setting__text"><div class="setting__title">Only message patients who opted in</div><div class="setting__desc">Blocks messages to patients whose consent is pending. Meta requires opt-in for business messages.</div></div>${sw('data-change="set-priv" data-k="requireOptIn"', p.requireOptIn, 'Only message patients who opted in')}</div>
            <div class="setting"><div class="setting__text"><div class="setting__title">Hide clinical details in the inbox</div><div class="setting__desc">Allergies and conditions stay on the patient's profile, out of the chat side panel.</div></div>${sw('data-change="set-priv" data-k="hideClinical"', p.hideClinical, 'Hide clinical details in the inbox')}</div>
            <div class="setting"><div class="setting__text"><div class="setting__title">Keep conversations for</div><div class="setting__desc">Older chats are deleted. Clinical records follow your records system's rules.</div>${cleanupNote(p)}</div><select class="select select--sm select--auto" data-change="set-retention" aria-label="Keep conversations for">${[12, 24, 36, 60].map(
              (mo) => html`<option value="${mo}" ${selected(p.retentionMonths === mo)}>${mo} months</option>`,
            )}</select></div>
            <div class="setting setting--stack"><div class="setting__text"><label class="setting__title" for="pv-words">Opt-out keywords</label><div class="setting__desc">A patient who sends one of these is marked as opted out. Separate them with commas.</div></div><input class="input input--sm" id="pv-words" name="optOutWords" value="${p.optOutWords}" data-field="optOutWords" data-change="set-optout" /><p class="field__error" data-err="optOutWords"></p></div>
          </section>
          <div class="col set-aside">
            <section class="card">
              <header class="card__head"><div class="grow"><h2 class="card__title">Consent</h2><p class="card__sub">Recorded on each patient's file.</p></div></header>
              <div class="card__body col" style="gap:14px">
                <div class="rem-big"><span class="rem-big__value tnum">${num(counts.opted_in)}</span><span class="muted">of ${num(s.patients.length)} patients can get WhatsApp messages</span></div>
                ${segBar(
                  Object.keys(CONSENT).map((k) => ({ value: counts[k], color: color[k], tip: tip(CONSENT[k].label, [[color[k], num(counts[k]), 'patients'], ['', pct(counts[k] / total), 'of all']], 'box') })),
                  'Patients by WhatsApp consent',
                )}
                <ul class="consent">${Object.entries(CONSENT).map(
                  ([k, v]) => html`<li><button type="button" class="consent__row" data-action="set-consent" data-v="${k}"><i class="key key--box" style="--k:${color[k]}"></i><span class="grow">${v.label}</span><b class="tnum">${num(counts[k])}</b><span class="muted tnum">${pct(counts[k] / total)}</span>${icon('chevR', 14)}</button></li>`,
                )}</ul>
              </div>
            </section>
            <p class="set-note">${icon('alert', 15)}<span><b>WhatsApp isn't a place for clinical detail.</b> Keep messages to times, directions and reminders; share results through your records system.</span></p>
          </div>
        </div>`;
    }

    // ---- Appearance ---------------------------------------------------------------
    function appearanceSec() {
      const p = prefs();
      const types = Object.entries(TYPE_COLOR);
      return html`${head('Appearance', 'Saved in this browser, for you only.')}
        <div class="set-split">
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
            ].map(([k, l]) => html`<button type="button" class="seg__btn ${p.density === k ? 'is-active' : ''}" data-action="set-density" data-v="${k}" aria-pressed="${String(p.density === k)}">${l}</button>`)}</div></div>
          </div></section>
          <section class="card colour-key">
            <header class="card__head"><div class="grow"><h2 class="card__title">What the colours mean</h2><p class="card__sub">The same in light and dark.</p></div></header>
            <div class="card__body col" style="gap:16px">
              <div><p class="colour-key__h">Visit types, in the schedule</p><ul class="colour-key__types">${types.map(([k, c]) => html`<li><i style="--c:${c}"></i>${k}</li>`)}</ul></div>
              <div><p class="colour-key__h">Visit status</p><div class="chips">${['booked', 'confirmed', 'arrived', 'in_consult', 'done', 'no_show'].map((k) => pill(STATUS[k].label, STATUS[k].tone, { dot: true }))}</div></div>
              <div><p class="colour-key__h">Messages</p><ul class="colour-key__ticks">
                <li>${ticks('sent')} Sent</li><li>${ticks('delivered')} Delivered</li><li>${ticks('read')} Read</li><li>${ticks('failed')} Not delivered</li>
              </ul></div>
              <p class="colour-key__now"><span class="colour-key__now-dot"></span>Saffron always means now, waiting or running late. Green means WhatsApp.</p>
            </div>
          </section>
        </div>`;
    }

    // ---- Data ---------------------------------------------------------------------
    function dataSec() {
      const s = db();
      const size = LIVE ? 0 : new Blob([JSON.stringify(s)]).size;
      const visits = LIVE ? s.meta.appointmentCount : s.appointments.length; // live: the browser holds only a window of them
      const quota = 5 * 1024 * 1024;
      const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;
      return html`${head('Data', LIVE ? "Back up or export your clinic's information." : 'Back up, export or start again with the information in this browser.')}
        <section class="card"><div class="card__body col" style="gap:14px">
          <div class="facts">${[
            ['Patients', num(s.patients.length)],
            ['Appointments', num(visits)],
            ['Conversations', num(s.conversations.length)],
            ['Templates', num(s.templates.length)],
          ].map(([l, v]) => html`<div class="fact"><div class="fact__label">${l}</div><div class="fact__value tnum">${v}</div></div>`)}</div>
          ${LIVE ? '' : html`<div class="store-meter">
            <div class="row"><span class="strong small grow">Stored in this browser</span><span class="small tnum"><b>${mb(size)}</b> <span class="muted">of about ${mb(quota)}</span></span></div>
            <span class="rtrack"><i style="width:${Math.min(100, (size / quota) * 100).toFixed(1)}%;--c:${size / quota > 0.8 ? 'var(--red)' : 'var(--primary)'}"></i></span>
            <p class="small muted">Nothing here leaves this device until the app is connected to a secure server.</p>
          </div>`}
        </div></section>
        <section class="card">
          <header class="card__head"><span class="card__icon">${icon('download', 16)}</span><h2 class="card__title grow">Export</h2></header>
          <div class="setting"><div class="setting__text"><div class="setting__title">Full backup</div><div class="setting__desc">Everything, settings included, as one JSON file you can restore later.</div></div><button type="button" class="btn" data-action="set-export">${icon('download', 15)} Download backup</button></div>
          <div class="setting"><div class="setting__text"><div class="setting__title">Patients</div><div class="setting__desc">${num(s.patients.length)} patients with contact details, tags and WhatsApp consent, for a spreadsheet.</div></div><button type="button" class="btn" data-action="set-export-patients">${icon('download', 15)} Export CSV</button></div>
          <div class="setting"><div class="setting__text"><div class="setting__title">Appointments</div><div class="setting__desc">${num(visits)} visits with clinician, status and reminder state, for a spreadsheet.</div></div><button type="button" class="btn" data-action="set-export-appts">${icon('download', 15)} Export CSV</button></div>
        </section>
        ${LIVE ? '' : html`<section class="card">
          <header class="card__head"><span class="card__icon">${icon('upload', 16)}</span><h2 class="card__title grow">Restore</h2></header>
          <div class="setting"><div class="setting__text"><div class="setting__title">Restore from a backup</div><div class="setting__desc">Replaces what is in this browser with a backup file downloaded above. You'll be asked first.</div></div>
            <label class="btn">${icon('upload', 15)} Choose file<input type="file" class="sr-only" accept="application/json,.json" data-change="set-restore" /></label>
          </div>
        </section>
        <section class="card danger-zone">
          <div class="setting"><div class="setting__text"><div class="setting__title">Reset demo data</div><div class="setting__desc">Every patient, appointment, conversation and setting goes back to fresh sample data. Appearance is kept. This can't be undone.</div></div><button type="button" class="btn btn--danger-solid" data-action="set-reset">${icon('refresh', 15)} Reset data</button></div>
        </section>`}`;
    }

    async function exportAppointments() {
      const { meta } = db();
      if (LIVE && meta.firstVisitAt != null) {
        // The browser holds only a window of the visits: fetch the rest first, and export nothing rather than part of them.
        try {
          await loadAppointments({ from: meta.firstVisitAt, to: meta.lastVisitAt + 1 });
        } catch {
          return toast("Couldn't load older visits. Try again.", { tone: 'warn' });
        }
      }
      const rows = [...db().appointments].sort((a, b) => a.start - b.start); // after the await: a refused save replaces the state
      const data = [
        ['Date', 'Time', 'Patient', 'Clinician', 'Type', 'Minutes', 'Status', 'Booked via', 'Reminder'],
        ...rows.map((a) => {
          const p = patient(a.patientId);
          return [
            dayKey(a.start),
            time(a.start),
            p ? `${p.first} ${p.last}` : '',
            clinician(a.clinicianId)?.name || '',
            a.type,
            a.dur,
            STATUS[a.status]?.label || a.status,
            a.source ? a.source.replace('_', '-') : '',
            a.reminder ? REMINDER_STATE[a.reminder.state]?.label || a.reminder.state : '',
          ];
        }),
      ];
      download(`appointments-${dayKey(now())}.csv`, toCSV(data), 'text/csv;charset=utf-8');
      toast(`Exported ${plural(rows.length, 'appointment')}`);
    }

    async function restoreFrom(file) {
      let data = null;
      try {
        data = JSON.parse(await file.text());
      } catch {
        return toast("That file isn't valid JSON.", { tone: 'warn' });
      }
      const why = checkBackup(data);
      if (why) return toast(why, { tone: 'warn' });
      const ok = await confirmDialog({
        title: 'Restore this backup?',
        text: `${plural(data.patients.length, 'patient')}, ${plural(data.appointments.length, 'appointment')} and ${plural(data.conversations.length, 'conversation')} replace everything in this browser now.`,
        confirm: 'Restore backup',
        danger: true,
      });
      if (!ok) return;
      replaceAll(data);
      savedAt = now();
      toast('Backup restored');
    }

    // ---- Render -------------------------------------------------------------------
    const VIEWS = { clinic: clinicSec, whatsapp: whatsappSec, reminders: remindersSec, 'auto-replies': autoRepliesSec, team: teamSec, privacy: privacySec, appearance: appearanceSec, data: dataSec };
    function renderSection() {
      pulse();
      nav();
      // Members see settings but can't change them; Appearance is per browser, so it stays open.
      const locked = section !== 'appearance' && !can('settings');
      const admins = db().team.filter((u) => u.access === 'Admin' && u.status === 'active').map((u) => u.name);
      setHTML(
        R('sec'),
        html`${locked ? html`<div class="banner banner--sky" data-slot="locked">${icon('lock', 16)} Only admins can change these settings. Ask ${admins.join(' or ')}.</div>` : ''}<fieldset class="set-fieldset" ${locked ? 'disabled' : ''}>${VIEWS[section]()}</fieldset>`,
      );
    }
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
          const token = `wpp-${[...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 14)}`;
          save((s) => (s.whatsapp.verifyToken = token));
          toast('New verify token saved. Paste it into Meta too.');
        },
        'set-code': (el) => {
          codeTab = el.dataset.v;
          renderSection();
        },
        'set-code-copy': () => copy((snippets()[codeTab] || snippets().send).code),
        'set-wa-check': () => {
          setupShown = true;
          renderSection();
        },
        'set-check-go': (el) => {
          const f = root.querySelector(el.dataset.sel);
          f?.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
          f?.focus({ preventScroll: true });
        },
        'set-wa-on': () => connectWhatsApp(),
        'set-wa-off': async () => {
          if (!(await confirmDialog({ title: 'Disconnect WhatsApp?', text: 'Reminders, broadcasts and replies stop until you connect a number again.', confirm: 'Disconnect', danger: true }))) return;
          save((s) => (s.whatsapp.connected = false));
          toast('WhatsApp disconnected');
        },
        'set-copy-hours': () => {
          const mon = db().clinic.hours[1];
          save((s) => {
            for (const i of [2, 3, 4, 5]) s.clinic.hours[i] = { ...mon };
          });
          toast(mon.closed ? 'Tuesday to Friday are now closed, like Monday' : `Tuesday to Friday now open ${clock(mon.open)}–${clock(mon.close)}`);
        },
        'set-rem-first': (el) => save((s) => (s.reminders.first = Number(el.dataset.h))),
        'set-rem-nudge-h': (el) => save((s) => (s.reminders.nudge.hours = Number(el.dataset.h))),
        'set-nudge-now': () => {
          const n = sendNudges(startOfDay(now()));
          if (n) toast(`Nudge sent to ${plural(n, 'patient')} who hadn't confirmed`);
          else toast('Nobody to nudge right now.', { tone: 'warn' });
        },
        'set-try-when': (el) => {
          tryWhen = el.dataset.v;
          renderSection();
        },
        'set-rule-del': (el) => save((s) => (s.autoReplies.rules = s.autoReplies.rules.filter((r) => r.id !== el.dataset.id))),
        'set-saved-del': (el) => save((s) => (s.savedReplies = s.savedReplies.filter((r) => r.id !== el.dataset.id))),
        'set-invite': () => inviteMember(),
        'set-people': (el) => {
          peopleView = el.dataset.v;
          renderSection();
        },
        'set-person': (el) => {
          const u = db().team.find((x) => x.id === el.dataset.id);
          if (!u) return;
          const mine = u.id === me().id;
          openPopover(
            el,
            html`<div class="menu">
              <button type="button" class="menu__item" data-action="set-p-edit" data-id="${u.id}">${icon('edit', 15)} Edit details</button>
              ${u.clinicianId ? html`<button type="button" class="menu__item" data-action="set-p-week" data-id="${u.clinicianId}">${icon('calendar', 15)} Open their week</button>` : ''}
              ${u.status === 'invited' ? html`<button type="button" class="menu__item" data-action="set-p-resend" data-id="${u.id}">${icon('send', 15)} Resend invite</button>` : ''}
              ${!mine && u.access !== 'Clinician' ? html`<div class="menu__sep"></div><button type="button" class="menu__item is-danger" data-action="set-p-remove" data-id="${u.id}">${icon('trash', 15)} Remove from team</button>` : ''}
            </div>`,
            {
              align: 'end',
              handlers: {
                click: {
                  'set-p-edit': (b) => editPerson(b.dataset.id),
                  'set-p-week': (b) => weekFor(b.dataset.id),
                  'set-p-resend': (b) => toast(`Invite sent again to ${db().team.find((x) => x.id === b.dataset.id)?.email}`),
                  'set-p-remove': async (b) => {
                    const x = db().team.find((v) => v.id === b.dataset.id);
                    if (!x) return;
                    if (x.access === 'Admin' && db().team.filter((v) => v.access === 'Admin' && v.status === 'active').length < 2) return toast('Keep at least one admin on the team.', { tone: 'warn' });
                    if (!(await confirmDialog({ title: `Remove ${x.name}?`, text: 'They lose access straight away. Their conversations become unassigned.', confirm: 'Remove', danger: true }))) return;
                    save((s) => {
                      s.team = s.team.filter((v) => v.id !== x.id);
                      s.conversations.forEach((c) => c.assigneeId === x.id && (c.assigneeId = null));
                    });
                    toast(`${x.name} removed`);
                  },
                },
              },
            },
          );
        },
        'set-consent': (el) => patientsWithConsent(el.dataset.v),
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
          download(`whatsappplus-backup-${dayKey(now())}.json`, exportJSON(), 'application/json');
          toast('Backup downloaded');
        },
        'set-export-patients': () => exportPatientsCSV(),
        'set-export-appts': () => exportAppointments(),
        'set-reset': async () => {
          if (!(await confirmDialog({ title: 'Reset all demo data?', text: 'Every change you made to patients, appointments, messages and settings is replaced with fresh sample data.', confirm: 'Reset data', danger: true }))) return;
          savedAt = 0;
          reset();
          toast('Demo data reset');
        },
      },
      input: {
        'set-ar-type': (el) => {
          const k = el.dataset.k;
          setHTML(slot(`count-${k}`), `${AUTO_MAX - el.value.length} characters left`);
          setHTML(slot(`prev-${k}`), autoPreview(k, el.value));
        },
        'set-try': (el) => {
          tryText = el.value;
          setHTML(slot('try'), tryResult());
        },
      },
      change: {
        'set-clinic': (el) => {
          const k = el.dataset.k;
          const v = el.value.trim();
          if (k === 'name' && !v) return fieldError(k, 'The clinic needs a name.');
          if (k === 'email' && v && !/^\S+@\S+\.\S+$/.test(v)) return fieldError(k, 'Enter a full email address, like hello@clinic.com.');
          if (k === 'phone' && v && phoneDigits(v).length < 7) return fieldError(k, 'Enter the full number, with the area code.');
          fieldError(k);
          save((s) => (s.clinic[k] = k === 'slotMins' ? Number(v) : v));
        },
        'set-day-open': (el) => {
          const i = Number(el.dataset.i);
          fieldError(`day${i}`);
          save((s) => (s.clinic.hours[i] = { ...s.clinic.hours[i], closed: !el.checked }));
        },
        'set-day-time': (el) => {
          const i = Number(el.dataset.i);
          const row = el.closest('.ohours__row');
          const open = row.querySelector(`[name="open${i}"]`).value;
          const close = row.querySelector(`[name="close${i}"]`).value;
          if (!open || !close) return fieldError(`day${i}`, 'Pick both times.');
          if (mins(open) >= mins(close)) return fieldError(`day${i}`, 'Closing time must be after opening time.');
          fieldError(`day${i}`);
          save((s) => (s.clinic.hours[i] = { ...s.clinic.hours[i], open, close }));
        },
        'set-wh': (el) => {
          const k = el.dataset.k;
          const v = el.value.trim();
          if (k === 'webhookUrl' && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(v)) return fieldError(k, 'The callback URL must be a full https:// address.');
          if (k === 'verifyToken' && v.length < 8) return fieldError(k, 'Use at least 8 characters.');
          fieldError(k);
          save((s) => (s.whatsapp[k] = v));
        },
        'set-wh-field': (el) =>
          save((s) => {
            const f = new Set(s.whatsapp.fields);
            if (el.checked) f.add(el.value);
            else f.delete(el.value);
            s.whatsapp.fields = FIELDS.filter((x) => f.has(x));
          }),
        'set-step': (el) => save((s) => (s.whatsapp.checklist[Number(el.dataset.i)] = el.checked)),
        'set-sim': (el) => {
          save((s) => (s.whatsapp.simulate = el.checked));
          toast(el.checked ? 'Demo patients will start writing in again' : 'Demo patients paused');
        },
        'set-rem-on': (el) => {
          save((s) => (s.reminders.enabled = el.checked));
          toast(el.checked ? 'Reminders turned on' : 'Reminders turned off');
        },
        'set-rem-nudge': (el) => save((s) => (s.reminders.nudge.enabled = el.checked)),
        'set-rem-confirm': (el) => save((s) => (s.reminders.askConfirm = el.checked)),
        'set-rem-missed': (el) => save((s) => (s.reminders.missed.enabled = el.checked)),
        'set-rem-time': (el) => el.value && save((s) => (s.reminders.sendAt = el.value)),
        'set-rem-tpl': (el) => save((s) => (s.reminders.templateId = el.value)),
        'set-ar-on': (el) => save((s) => (s.autoReplies[el.dataset.k].enabled = el.checked)),
        'set-ar-text': (el) => {
          const k = el.dataset.k;
          const v = el.value.trim();
          if (!v) return fieldError(`ar-${k}`, 'Write the message, or switch it off.');
          fieldError(`ar-${k}`);
          save((s) => (s.autoReplies[k].text = v));
        },
        'set-try-first': (el) => {
          tryFirst = el.checked;
          setHTML(slot('try'), tryResult());
        },
        'set-rule-toggle': (el) => save((s) => (s.autoReplies.rules.find((r) => r.id === el.dataset.id).enabled = el.checked)),
        'set-priv': (el) => save((s) => (s.privacy[el.dataset.k] = el.checked)),
        'set-retention': (el) => save((s) => (s.privacy.retentionMonths = Number(el.value))),
        'set-optout': (el) => {
          const words = [...new Set(el.value.split(',').map((w) => w.trim().toUpperCase()).filter(Boolean))];
          if (!words.length) return fieldError('optOutWords', 'Keep at least one word, like STOP.');
          fieldError('optOutWords');
          save((s) => (s.privacy.optOutWords = words.join(', ')));
        },
        'set-restore': (el) => {
          const file = el.files?.[0];
          el.value = '';
          if (file) restoreFrom(file);
        },
      },
      submit: {
        'set-rule-add': (form) => {
          const kw = form.elements.kw.value.trim().toLowerCase();
          const reply = form.elements.reply.value.trim();
          if (!kw || !reply) return toast('Add a keyword and a reply.', { tone: 'warn' });
          if (db().autoReplies.rules.some((r) => r.keyword === kw)) return toast(`There is already a reply for "${kw}".`, { tone: 'warn' });
          form.reset();
          save((s) => s.autoReplies.rules.push({ id: uid('r'), keyword: kw, reply, enabled: true }));
        },
        'set-saved-add': (form) => {
          const title = form.elements.title.value.trim();
          const text = form.elements.text.value.trim();
          if (!title || !text) return toast('Add a title and the reply text.', { tone: 'warn' });
          form.reset();
          save((s) => s.savedReplies.push({ id: uid('s'), title, text }));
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
