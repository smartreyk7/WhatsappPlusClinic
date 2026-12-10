// Broadcast composer: a full page in four steps (template, audience, details, send) with
// the message previewed for real recipients beside it.
// #/campaigns/new · #/campaigns/new/<templateId or audience key> · #/campaigns/<id>/edit
import { gsap } from 'gsap';
import { html, setHTML, onAll, keepInputs } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { now } from '../core/clock.js';
import { reduced } from '../core/anim.js';
import { time, shortDay, weekday, dayKey, fromDayKey, hhmm, parseHHMM, atTime, num, plural, pct } from '../core/format.js';
import { audience, audienceOptions, audienceHint, audienceLabel, patient, templateUsage, nextWorkingDay, nextVisit } from '../core/select.js';
import { saveBroadcast, sendBroadcast, broadcastIssue, broadcastVars, defaultFill, templateById, sendBlock } from '../core/ops.js';
import { avatar, pill, empty } from '../core/ui.js';
import { TEMPLATE_CATEGORY, PARAM_LABELS } from '../data/defs.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/overlay.js';
import { waMessage, waScreen } from '../ui/wa.js';

const STEPS = ['Template', 'Audience', 'Details', 'Send'];
// What a broadcast variable can be filled with. Dates and times are each patient's next visit.
const FILL = [
  ['first_name', 'First name'],
  ['clinician', 'Usual clinician'],
  ['clinic', 'Clinic name'],
  ['date', 'Next visit date'],
  ['time', 'Next visit time'],
  ['custom', 'Same text for everyone'],
];
const CATEGORY_NOTE = {
  utility: 'Utility templates must be about care the patient already has: reminders, results, recalls. Anything promotional needs a Marketing template.',
  marketing: 'Marketing messages only go to patients who opted in, and they can reply STOP at any time.',
};
const humanize = (name) => {
  const s = String(name || '').replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const usable = (t) => t.category !== 'authentication' && t.status !== 'rejected';

export default {
  mount(root, params = {}) {
    const editing = params.id ? db().broadcasts.find((b) => b.id === params.id) : null;
    if (params.id && (!editing || (editing.status !== 'draft' && editing.status !== 'scheduled'))) {
      toast(editing ? 'That broadcast has already gone out, so it can’t be changed.' : 'That broadcast no longer exists.', { tone: 'warn' });
      location.replace('#/campaigns');
      return {};
    }
    const preset = params.preset ? decodeURIComponent(params.preset) : '';
    const presetTpl = preset && templateById(preset);
    const presetAud = !presetTpl && audienceOptions().some(([k]) => k === preset) ? preset : null;
    const start = atTime(nextWorkingDay(now()), 9, 0);

    const st = {
      tplId: editing?.templateId || (presetTpl && usable(presetTpl) ? presetTpl.id : null),
      aud: editing?.audience || presetAud || 'all',
      fill: null,
      name: editing?.name || '',
      named: !!editing, // the name was typed, so changing template no longer renames it
      when: editing?.status === 'scheduled' ? 'later' : 'now',
      at: editing?.scheduledAt || start,
      step: 1,
      sample: 0,
      dirty: false,
      error: '',
    };
    const tpl = () => (st.tplId ? templateById(st.tplId) : null);
    st.fill = editing?.fill && tpl() && editing.fill.length === (tpl().params || []).length ? structuredClone(editing.fill) : defaultFill(tpl());
    if (!st.name && tpl()) st.name = humanize(tpl().name);
    if (editing) st.step = 4;
    else if (st.tplId) st.step = 2;

    root.innerHTML = String(html`
      <div class="compose" data-anim>
        <nav class="compose__steps" aria-label="Broadcast steps" data-region="steps"></nav>
        <section class="card compose__panel">
          <div class="compose__main" data-region="main"></div>
          <footer class="compose__foot" data-region="foot"></footer>
        </section>
        <aside class="compose__preview" aria-label="Message preview" data-region="preview"></aside>
      </div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);

    // ---- Derived state ----
    const draft = () => ({ templateId: st.tplId, audience: st.aud, fill: st.fill });
    const recipients = () => audience(st.aud).ids;
    const sampleP = () => {
      const ids = recipients();
      return ids.length ? patient(ids[st.sample % Math.min(ids.length, 25)]) : null;
    };
    const missing = () => st.fill.map((f, i) => (f.key === 'custom' && !String(f.text || '').trim() ? i : -1)).filter((i) => i >= 0);
    const done = (n) => (n === 1 ? !!tpl() : n === 2 ? recipients().length > 0 : n === 3 ? !!tpl() && !missing().length : false);
    const whenText = () => (st.when === 'now' ? 'Right away' : `${shortDay(st.at)} at ${time(st.at)}`);

    function header() {
      setHeader({
        title: editing ? `Edit ${editing.name}` : 'New broadcast',
        sub: 'Send an approved WhatsApp template to a group of patients',
        actions: html`<a class="btn btn--ghost" href="#/campaigns">${icon('chevL', 16)} Campaigns</a>`,
      });
    }

    function steps() {
      const t = tpl();
      const ids = recipients();
      const subs = [
        t ? t.name : 'Not chosen',
        `${audienceLabel(st.aud)} · ${num(ids.length)}`,
        !t ? '—' : !st.fill.length ? 'Nothing to fill in' : missing().length ? `${plural(missing().length, 'detail')} to fill in` : `${plural(st.fill.length, 'detail')} set`,
        whenText(),
      ];
      setHTML(
        R('steps'),
        html`<ol class="stepper">${STEPS.map((label, i) => {
          const n = i + 1;
          const locked = n > 1 && !t;
          const ok = !locked && done(n);
          return html`<li><button type="button" class="stepper__item ${st.step === n ? 'is-current' : ''} ${ok ? 'is-done' : ''}" data-action="bc-step" data-n="${n}" ${locked ? 'disabled' : ''} ${st.step === n ? 'aria-current="step"' : ''}>
            <span class="stepper__num">${ok && st.step !== n ? icon('check', 13) : n}</span>
            <span class="stepper__txt"><b>${label}</b><span>${subs[i]}</span></span>
          </button></li>`;
        })}</ol>`,
      );
    }

    // ---- Step panels ----
    function stepTemplate() {
      const usage = templateUsage();
      const list = db().templates.filter(usable);
      return html`<p class="compose__kicker">Step 1 of 4</p><h2 class="compose__title">Choose a template</h2>
        <p class="compose__lead">Only templates Meta approved can be sent. One still in review can be saved as a draft.</p>
        <dl class="cat-note">${['utility', 'marketing'].map((k) => html`<div><dt>${pill(TEMPLATE_CATEGORY[k].label, TEMPLATE_CATEGORY[k].tone, { sm: true })}</dt><dd>${CATEGORY_NOTE[k]}</dd></div>`)}</dl>
        ${list.length
          ? html`<div class="tpick-grid" role="radiogroup" aria-label="Template">${list.map((t) => {
              const u = usage.get(t.name);
              const on = t.id === st.tplId;
              return html`<button type="button" class="tpick ${on ? 'is-on' : ''}" role="radio" aria-checked="${String(on)}" data-action="bc-tpl" data-id="${t.id}">
                <span class="tpick__head"><span class="tpick__name">${t.name}</span>${pill(TEMPLATE_CATEGORY[t.category].label, TEMPLATE_CATEGORY[t.category].tone, { sm: true })}${t.status === 'pending' ? pill('In review', 'amber', { sm: true }) : ''}<span class="radio-dot" aria-hidden="true"></span></span>
                <span class="tpick__body">${t.header ? html`<b>${t.header}</b> ` : ''}${t.body.split(/(\{\{\d+\}\})/g).map((s) => {
                  const m = /^\{\{(\d+)\}\}$/.exec(s);
                  return m ? html`<mark class="wa-var is-slot" title="${s}">${PARAM_LABELS[t.params?.[m[1] - 1]] || s}</mark>` : s;
                })}</span>
                <span class="tpick__foot">${icon('send', 12)} ${u?.sent ? `${num(u.sent)} sent · ${pct(u.read / u.sent)} read` : 'Not sent yet'}</span>
              </button>`;
            })}</div>`
          : empty('No templates to send', 'Submit a template to Meta first. Approval usually takes minutes.', 'template', html`<a class="btn btn--sm" href="#/campaigns/templates/new">New template</a>`)}`;
    }

    function stepAudience() {
      const groups = [
        ['Everyone', audienceOptions().filter(([k]) => !k.includes(':')), (k) => (k === 'recall' ? 'calendar' : 'users')],
        ['By tag', audienceOptions().filter(([k]) => k.startsWith('tag:')), () => 'tag'],
        ['By usual clinician', audienceOptions().filter(([k]) => k.startsWith('clin:')), () => 'user'],
      ];
      const a = audience(st.aud);
      const people = a.ids.slice(0, 5).map(patient).filter(Boolean);
      const t = tpl();
      return html`<p class="compose__kicker">Step 2 of 4</p><h2 class="compose__title">Choose who gets it</h2>
        <p class="compose__lead">Only patients who opted in to WhatsApp receive broadcasts.</p>
        ${groups.map(
          ([title, opts, ico]) => html`<fieldset class="aud-group"><legend>${title}</legend><div class="aud-grid" role="radiogroup" aria-label="${title}">${opts.map(([k, label]) => {
            const g = audience(k);
            const n = g.ids.length;
            const on = k === st.aud;
            const hint = !k.includes(':') ? audienceHint(k) : g.excluded ? `${num(g.excluded)} without WhatsApp consent` : 'Everyone opted in';
            return html`<button type="button" class="aud ${on ? 'is-on' : ''}" role="radio" aria-checked="${String(on)}" data-action="bc-aud" data-k="${k}">
              <span class="aud__ico">${icon(ico(k), 15)}</span><span class="aud__txt"><b>${label}</b><span>${hint}</span></span><span class="aud__n tnum">${num(n)}</span>
            </button>`;
          })}</div></fieldset>`,
        )}
        <div class="reach">
          <div class="reach__top"><b class="reach__n tnum">${num(a.ids.length)}</b><span>${a.ids.length === 1 ? 'patient gets this' : 'patients get this'}</span>
            <span class="reach__faces">${people.map((p) => avatar(`${p.first} ${p.last}`, 'sm', p.id))}${a.ids.length > 5 ? html`<span class="reach__more">+${num(a.ids.length - 5)}</span>` : ''}</span></div>
          <span class="reach__bar"><i style="width:${a.total ? ((a.ids.length / a.total) * 100).toFixed(1) : 0}%"></i></span>
          <p class="reach__out">${a.excluded ? html`${icon('lock', 13)} ${num(a.excluded)} left out with no WhatsApp consent${a.optedOut ? ` (${num(a.optedOut)} opted out, ${num(a.pending)} not asked yet)` : ''}` : 'Everyone in this group opted in.'}</p>
        </div>
        ${t && CATEGORY_NOTE[t.category] ? html`<p class="bc__note">${icon('shield', 14)}<span><b>${TEMPLATE_CATEGORY[t.category].label} template.</b> ${CATEGORY_NOTE[t.category]}</span></p>` : ''}`;
    }

    function stepDetails() {
      const t = tpl();
      const p = sampleP();
      const vals = p ? broadcastVars(t, st.fill, p) : [];
      const usesVisit = st.fill.some((f) => f.key === 'date' || f.key === 'time');
      const noVisit = usesVisit ? recipients().filter((id) => !nextVisit(id)).length : 0;
      return html`<p class="compose__kicker">Step 3 of 4</p><h2 class="compose__title">Fill in the details</h2>
        <p class="compose__lead">Each {{n}} is filled in for every patient as the message goes out.</p>
        ${st.fill.length
          ? html`<div class="fills">${st.fill.map((f, i) => {
              const miss = f.key === 'custom' && !String(f.text || '').trim();
              return html`<div class="fill ${st.error && miss ? 'is-missing' : ''}">
                <mark class="wa-var is-slot fill__tag">{{${i + 1}}}</mark>
                <div class="field"><label class="field__label" for="bc-fill-${i}">Fill {{${i + 1}}} with</label>
                  <select class="select" id="bc-fill-${i}" name="fill${i}" data-change="bc-fill" data-i="${i}">${FILL.map(([k, l]) => html`<option value="${k}" ${k === f.key ? 'selected' : ''}>${l}</option>`)}</select></div>
                ${f.key === 'custom'
                  ? html`<div class="field"><label class="field__label" for="bc-text-${i}">Text for everyone</label><input class="input" id="bc-text-${i}" name="text${i}" maxlength="60" value="${f.text || ''}" placeholder="${(t.params?.[i] && PARAM_LABELS[t.params[i]]) || 'e.g. December 24'}" data-input="bc-text" data-i="${i}" autocomplete="off" /></div>`
                  : html`<p class="fill__eg">${p ? html`${p.first} ${p.last[0]}. gets <mark class="wa-var">${vals[i] || '—'}</mark>` : 'Filled in for each patient'}</p>`}
              </div>`;
            })}</div>`
          : html`<p class="bc__note">${icon('check', 14)}<span>${t.name} has nothing to fill in. Every patient gets the same text.</span></p>`}
        ${noVisit ? html`<p class="bc__note is-warn">${icon('alert', 14)}<span><b>${plural(noVisit, 'recipient')} ${noVisit === 1 ? 'has' : 'have'} no upcoming visit</b>, so they get “your appointment date” instead of a real one. Use text for everyone, or pick an audience with booked visits.</span></p>` : ''}`;
    }

    function stepSend() {
      const t = tpl();
      const a = audience(st.aud);
      const nwd = nextWorkingDay(now());
      const quick = [atTime(nwd, 9, 0), atTime(nwd, 12, 30), atTime(nextWorkingDay(nwd), 9, 0)];
      const issue = broadcastIssue(draft()) || sendBlock();
      const h = Number(hhmm(st.at).slice(0, 2));
      const late = st.when === 'later' && (h < 8 || h >= 20);
      const past = st.when === 'later' && st.at <= now();
      return html`<p class="compose__kicker">Step 4 of 4</p><h2 class="compose__title">Name it and send</h2>
        <p class="compose__lead">Send it now, or pick a time when patients are awake.</p>
        <div class="field"><label class="field__label" for="bc-name">Broadcast name</label><input class="input" id="bc-name" name="name" value="${st.name}" maxlength="80" placeholder="e.g. Winter flu reminders" data-input="bc-name" autocomplete="off" /><p class="field__hint">Only your team sees this.</p></div>
        <div class="when" role="radiogroup" aria-label="When to send">
          ${[
            ['now', 'send', 'Send now', 'Starts right away and takes a minute or two'],
            ['later', 'clock', 'Schedule', 'Goes out on its own at the time you pick'],
          ].map(([k, ico, l, d]) => html`<button type="button" class="aud when__opt ${st.when === k ? 'is-on' : ''}" role="radio" aria-checked="${String(st.when === k)}" data-action="bc-when" data-v="${k}"><span class="aud__ico">${icon(ico, 15)}</span><span class="aud__txt"><b>${l}</b><span>${d}</span></span><span class="radio-dot" aria-hidden="true"></span></button>`)}
        </div>
        ${st.when === 'later'
          ? html`<div class="when__at">
              <div class="form-grid"><div class="field"><label class="field__label" for="bc-date">Date</label><input class="input" type="date" id="bc-date" name="date" value="${dayKey(st.at)}" min="${dayKey(now())}" data-change="bc-at" /></div>
              <div class="field"><label class="field__label" for="bc-time">Time</label><input class="input" type="time" id="bc-time" name="time" step="300" value="${hhmm(st.at)}" data-change="bc-at" /></div></div>
              <div class="chips">${quick.map((q) => html`<button type="button" class="chip chip--sm ${q === st.at ? 'is-active' : ''}" data-action="bc-quick" data-t="${q}">${weekday(q)} ${time(q)}</button>`)}</div>
              ${past ? html`<p class="bc__note is-bad">${icon('alert', 14)}<span>That time has passed. Pick a time in the future.</span></p>` : late ? html`<p class="bc__note is-warn">${icon('moon', 14)}<span>${time(st.at)} is when many patients are asleep. Most clinics send between 9 AM and 6 PM.</span></p>` : ''}
            </div>`
          : ''}
        <dl class="summary">
          <div><dt>Template</dt><dd>${t.name}</dd></div>
          <div><dt>Audience</dt><dd>${audienceLabel(st.aud)}</dd></div>
          <div><dt>Recipients</dt><dd class="tnum">${num(a.ids.length)}${a.excluded ? html`<span>${num(a.excluded)} left out</span>` : ''}</dd></div>
          <div><dt>When</dt><dd>${whenText()}</dd></div>
        </dl>
        ${issue ? html`<p class="bc__note is-warn">${icon('alert', 14)}<span>${issue}${t.status === 'pending' ? ' Save it as a draft and send it once Meta approves.' : ''}</span></p>` : ''}`;
    }

    let lastStep = st.step;
    function main() {
      const box = R('main');
      keepInputs(box, () => setHTML(box, [stepTemplate, stepAudience, stepDetails, stepSend][st.step - 1]()), { values: false });
      if (lastStep !== st.step && !reduced()) gsap.fromTo(box, { opacity: 0, x: (st.step > lastStep ? 1 : -1) * 14 }, { opacity: 1, x: 0, duration: 0.28, ease: 'power2.out', clearProps: 'transform,opacity' });
      lastStep = st.step;
    }

    function foot() {
      const t = tpl();
      const n = recipients().length;
      let next;
      if (st.step < 4) next = html`<button type="button" class="btn btn--primary" data-action="bc-next" ${st.step === 1 && !t ? 'disabled' : ''}>Continue ${icon('chevR', 15)}</button>`;
      else {
        // A template Meta hasn't approved can only be kept as a draft; the step explains why.
        const off = t.status !== 'approved' ? html`disabled title="${t.name} isn't approved yet"` : '';
        next =
          st.when === 'later'
            ? html`<button type="button" class="btn btn--primary" data-action="bc-schedule" ${off}>${icon('clock', 15)} Schedule</button>`
            : html`<button type="button" class="btn btn--wa" data-action="bc-send" ${off}>${icon('send', 15)} Send to ${num(n)}</button>`;
      }
      setHTML(
        R('foot'),
        html`<button type="button" class="btn btn--ghost" data-action="bc-cancel">Cancel</button><span class="grow"></span>
          ${t ? html`<button type="button" class="btn" data-action="bc-draft">${editing?.status === 'scheduled' ? 'Save as draft' : 'Save draft'}</button>` : ''}
          ${st.step > 1 ? html`<button type="button" class="btn" data-action="bc-back">${icon('chevL', 15)} Back</button>` : ''}${next}`,
      );
    }

    function preview() {
      const t = tpl();
      if (!t) return setHTML(R('preview'), waScreen(html`<p class="wa-screen__empty">${icon('template', 18)} Choose a template to see the message.</p>`));
      const ids = recipients();
      const p = sampleP();
      const pool = Math.min(ids.length, 25);
      setHTML(
        R('preview'),
        waScreen(
          waMessage(t, p ? broadcastVars(t, st.fill, p) : null, { labels: (t.params || []).map((k) => PARAM_LABELS[k] || 'Text') }),
          p
            ? html`<span>Previewing as <b>${p.first} ${p.last}</b></span><span class="grow"></span>${
                pool > 1
                  ? html`<button type="button" class="btn btn--ghost btn--icon btn--sm" data-action="bc-sample" data-d="-1" aria-label="Previous patient">${icon('chevL', 15)}</button><button type="button" class="btn btn--ghost btn--icon btn--sm" data-action="bc-sample" data-d="1" aria-label="Next patient">${icon('chevR', 15)}</button>`
                  : ''
              }`
            : html`<span>Nobody in this audience opted in yet.</span>`,
        ),
      );
    }

    function render() {
      header();
      steps();
      main();
      foot();
      preview();
    }
    const changed = () => {
      st.dirty = true;
      steps();
      preview();
      foot();
    };

    // ---- Saving ----
    function current() {
      // It may have gone out (its schedule came due) while this page was open.
      if (!editing) return true;
      const b = db().broadcasts.find((x) => x.id === editing.id);
      if (b && (b.status === 'draft' || b.status === 'scheduled')) return true;
      toast('This broadcast has already gone out, so it can’t be changed.', { tone: 'warn' });
      leave();
      return false;
    }
    const record = (status, scheduledAt = null) => ({ name: st.name.trim() || humanize(tpl().name), templateId: st.tplId, audience: st.aud, fill: structuredClone(st.fill), status, scheduledAt });
    const goTo = (n) => {
      st.step = n;
      steps();
      main();
      foot();
      root.querySelector('.compose__panel').scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    };
    function firstProblem() {
      if (!tpl()) return [1, 'Choose a template.'];
      if (!recipients().length) return [2, 'Nobody in this audience has opted in to WhatsApp. Pick another audience.'];
      if (missing().length) {
        st.error = 'missing';
        return [3, `Fill in {{${missing()[0] + 1}}} so no placeholder reaches patients.`];
      }
      return null;
    }
    function leave() {
      st.dirty = false;
      location.hash = '#/campaigns';
    }

    const off = onAll({
      click: {
        'bc-step': (el) => goTo(Number(el.dataset.n)),
        'bc-next': () => {
          if (st.step === 1 && !tpl()) return;
          goTo(st.step + 1);
        },
        'bc-back': () => goTo(Math.max(1, st.step - 1)),
        'bc-tpl': (el) => {
          if (st.tplId === el.dataset.id) return;
          const prev = tpl();
          st.tplId = el.dataset.id;
          st.fill = defaultFill(tpl());
          if (!st.named || st.name === humanize(prev?.name)) st.name = humanize(tpl().name);
          st.error = '';
          main();
          changed();
        },
        'bc-aud': (el) => {
          st.aud = el.dataset.k;
          st.sample = 0;
          main();
          changed();
        },
        'bc-when': (el) => {
          st.when = el.dataset.v;
          if (st.when === 'later' && st.at <= now()) st.at = atTime(nextWorkingDay(now()), 9, 0);
          main();
          changed();
        },
        'bc-quick': (el) => {
          st.at = Number(el.dataset.t);
          main();
          changed();
        },
        'bc-sample': (el) => {
          const pool = Math.min(recipients().length, 25);
          st.sample = (st.sample + Number(el.dataset.d) + pool) % pool;
          preview();
          if (st.step === 3) main();
        },
        'bc-cancel': async () => {
          if (st.dirty && !(await confirmDialog({ title: 'Discard this broadcast?', text: 'Your changes will be lost. Save a draft to keep them.', confirm: 'Discard', danger: true }))) return;
          leave();
        },
        'bc-draft': () => {
          if (!tpl() || !current()) return;
          saveBroadcast(record('draft'), editing?.id);
          toast(editing ? 'Draft saved' : `“${record('draft').name}” saved as a draft`);
          leave();
        },
        'bc-schedule': () => {
          if (!current()) return;
          const bad = firstProblem();
          if (bad) {
            toast(bad[1], { tone: 'warn' });
            return goTo(bad[0]);
          }
          const why = broadcastIssue(draft());
          if (why) return toast(why, { tone: 'warn' });
          if (st.at <= now()) return toast('Pick a time in the future.', { tone: 'warn' });
          saveBroadcast(record('scheduled', st.at), editing?.id);
          toast(`“${record('scheduled').name}” will go out ${shortDay(st.at)} at ${time(st.at)}`);
          leave();
        },
        'bc-send': async () => {
          if (!current()) return;
          const bad = firstProblem();
          if (bad) {
            toast(bad[1], { tone: 'warn' });
            return goTo(bad[0]);
          }
          const why = broadcastIssue(draft()) || sendBlock();
          if (why) return toast(why, { tone: 'warn' });
          const n = recipients().length;
          const yes = await confirmDialog({ title: `Send to ${plural(n, 'patient')} now?`, text: `“${st.name.trim() || humanize(tpl().name)}” goes out right away. A broadcast can't be recalled once it's sent.`, confirm: `Send to ${num(n)}` });
          if (!yes || !current()) return;
          const id = saveBroadcast(record('draft'), editing?.id);
          if (!sendBroadcast(id)) return toast('It couldn’t be sent right now, so it was saved as a draft.', { tone: 'warn' });
          toast(`Sending to ${plural(n, 'patient')}`);
          leave();
        },
      },
      change: {
        'bc-fill': (el) => {
          const i = Number(el.dataset.i);
          st.fill[i] = el.value === 'custom' ? { key: 'custom', text: st.fill[i]?.text || '' } : { key: el.value };
          main();
          changed();
        },
        'bc-at': () => {
          const d = root.querySelector('#bc-date')?.value;
          const tm = root.querySelector('#bc-time')?.value;
          if (!d || !tm) return;
          const { h, m } = parseHHMM(tm);
          st.at = atTime(fromDayKey(d), h, m);
          main();
          changed();
        },
      },
      input: {
        'bc-name': (el) => {
          st.name = el.value;
          st.named = true;
          st.dirty = true;
        },
        'bc-text': (el) => {
          st.fill[Number(el.dataset.i)].text = el.value;
          changed();
        },
      },
    });

    render();
    return {
      refresh() {
        // Counts and the preview follow the data; the open form keeps what is being typed.
        steps();
        preview();
        foot();
        if (!R('main').contains(document.activeElement)) main();
      },
      unmount: off,
    };
  },
};
