// Template editor: write a WhatsApp message template, see it as patients will, check it
// against Meta's rules and submit it for review.
// #/campaigns/templates/new · #/campaigns/templates/<id>/copy · #/campaigns/templates/<id>/edit (rejected ones)
import { html, setHTML, onAll, keepInputs } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { db } from '../core/store.js';
import { submitTemplate, resubmitTemplate, templateById } from '../core/ops.js';
import { pill } from '../core/ui.js';
import { TEMPLATE_CATEGORY, PARAM_LABELS, LANGUAGES } from '../data/defs.js';
import { setHeader } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/overlay.js';
import { waMessage, waScreen } from '../ui/wa.js';

const LIMIT = { header: 60, body: 1024, footer: 60, button: 25 };
const CATEGORY_HELP = {
  utility: 'About care the patient already has: reminders, results, recalls. No promotions.',
  marketing: 'Offers, news and campaigns. Only for opted-in patients, with a way to opt out.',
  authentication: 'One-time login codes. The message is the code and a security line.',
};
const SOURCES = ['first_name', 'clinician', 'date', 'time', 'clinic', 'code', 'custom'];
const SAMPLE = { first_name: 'Maria', clinician: 'Dr. Patel', date: 'Monday, March 3', time: '10:30 AM', code: '483920', custom: '' };
const PROMO = /\b(\d+\s?%\s?off|discounts?|offers?|sale|deals?|promo(tion)?s?|coupons?|free gift|limited time|special price)\b/i;
const OPT_OUT = /\b(stop|opt[ -]?out|unsubscribe)\b/i;
const VARS = /\{\{(\d+)\}\}/g;

export default {
  mount(root, params = {}) {
    const src = params.id ? templateById(params.id) : null;
    if (params.id && !src) {
      toast('That template no longer exists.', { tone: 'warn' });
      location.replace('#/campaigns/templates');
      return {};
    }
    // Only a rejected template is changed in place; anything else is copied.
    const editing = src && params.mode === 'edit' && src.status === 'rejected' ? src : null;
    const uniqueName = (base) => {
      let n = `${base}_copy`;
      for (let i = 2; db().templates.some((t) => t.name === n); i++) n = `${base}_copy${i}`;
      return n;
    };
    const st = {
      name: editing ? src.name : src ? uniqueName(src.name) : '',
      language: src?.language || 'English',
      category: src?.category || 'utility',
      header: src?.header || '',
      body: src?.body || '',
      footer: src?.footer || '',
      buttons: src?.buttons ? [...src.buttons] : [],
      params: src?.params ? [...src.params] : [],
      samples: src?.samples ? [...src.samples] : [],
      tried: false, // submit was pressed: show every problem
      dirty: false,
    };

    root.innerHTML = String(html`
      <div class="tpl-edit" data-anim>
        <form class="tpl-edit__form" id="tpl-form" novalidate data-submit="te-submit">
          ${editing?.reason ? html`<p class="bc__note is-bad">${icon('alert', 14)}<span><b>Meta rejected it:</b> ${editing.reason}</span></p>` : ''}
          <section class="card tpl-sec"><h2 class="tpl-sec__title">Basics</h2><div data-region="basics"></div></section>
          <section class="card tpl-sec"><h2 class="tpl-sec__title">Message</h2><div data-region="message"></div></section>
          <section class="card tpl-sec" data-region="vars-card"><h2 class="tpl-sec__title">Variables</h2><p class="tpl-sec__lead">Say what fills each {{n}}, and give Meta a realistic, made-up example to review.</p><div data-region="vars"></div></section>
        </form>
        <aside class="tpl-edit__side">
          <div data-region="preview"></div>
          <section class="card tpl-check"><h2 class="tpl-sec__title">Before you submit</h2><ul class="checklist" data-region="checks"></ul></section>
        </aside>
        <div class="tpl-edit__actions"><button type="button" class="btn btn--ghost" data-action="te-cancel">Cancel</button><button type="submit" form="tpl-form" class="btn btn--primary">${icon('send', 15)} ${editing ? 'Resubmit for review' : 'Submit for review'}</button></div>
      </div>`);
    const R = (name) => root.querySelector(`[data-region="${name}"]`);

    // ---- Rules ----
    const nums = () => [...st.body.matchAll(VARS)].map((m) => Number(m[1]));
    const count = () => (nums().length ? Math.max(...nums()) : 0);
    function syncParams() {
      const n = count();
      st.params = Array.from({ length: n }, (_, i) => st.params[i] || (i === 0 && st.category !== 'authentication' ? 'first_name' : st.category === 'authentication' ? 'code' : 'custom'));
      st.samples = Array.from({ length: n }, (_, i) => st.samples[i] ?? (st.params[i] === 'clinic' ? db().clinic.name : SAMPLE[st.params[i]] || ''));
    }
    function checks() {
      const name = st.name.trim();
      const body = st.body.trim();
      const n = nums();
      const inOrder = n.every((x) => x >= 1) && Array.from({ length: count() }, (_, i) => n.includes(i + 1)).every(Boolean);
      const list = [
        ['name', 'A name in lowercase letters, numbers and underscores', /^[a-z0-9_]{3,60}$/.test(name)],
        ['name', 'A name no other template uses', !!name && !db().templates.some((t) => t.name === name && t.id !== editing?.id)],
        ['body', 'A message body', !!body],
        ['body', 'Variables numbered in order from {{1}}', inOrder],
        ['vars', 'An example for every variable', st.samples.every((s) => String(s || '').trim())],
      ];
      if (st.category !== 'authentication') list.push(['body', 'The message doesn’t start or end with a variable', !!body && !/^\{\{\d+\}\}/.test(body) && !/\{\{\d+\}\}[.!?]?$/.test(body)]);
      if (st.category === 'utility') list.push(['body', 'No promotional wording like offers or discounts', !PROMO.test(`${st.header} ${st.body} ${st.footer} ${st.buttons.join(' ')}`)]);
      if (st.category === 'marketing') list.push(['footer', 'A way to opt out, such as “Reply STOP to opt out”', OPT_OUT.test(`${st.body} ${st.footer} ${st.buttons.join(' ')}`)]);
      if (st.category === 'authentication') list.push(['body', 'The code as {{1}}', n.includes(1)]);
      return list;
    }

    // ---- Panels ----
    function basics() {
      return html`<div class="form-grid">
          <div class="field"><label class="field__label" for="te-name">Name</label>
            <input class="input mono" id="te-name" name="name" value="${st.name}" placeholder="e.g. vaccine_reminder" maxlength="60" autocomplete="off" spellcheck="false" data-input="te-name" ${editing ? 'readonly' : ''} />
            <p class="field__hint">${editing ? 'A submitted template keeps its name.' : 'Lowercase letters, numbers and underscores. Patients never see it.'}</p></div>
          <div class="field"><label class="field__label" for="te-lang">Language</label><select class="select" id="te-lang" name="language" data-change="te-lang">${LANGUAGES.map((l) => html`<option ${l === st.language ? 'selected' : ''}>${l}</option>`)}</select></div>
        </div>
        <div class="field"><span class="field__label" id="te-cat-label">Category</span>
          <div class="cat-pick" role="radiogroup" aria-labelledby="te-cat-label">${Object.entries(TEMPLATE_CATEGORY).map(
            ([k, d]) => html`<button type="button" class="aud ${st.category === k ? 'is-on' : ''}" role="radio" aria-checked="${String(st.category === k)}" data-action="te-cat" data-v="${k}" ${editing ? 'disabled' : ''}>
              <span class="aud__txt">${pill(d.label, d.tone, { sm: true })}<span>${CATEGORY_HELP[k]}</span></span><span class="radio-dot" aria-hidden="true"></span></button>`,
          )}</div></div>`;
    }

    const counter = (v, max) => html`<span class="te-count ${v.length > max * 0.9 ? 'is-near' : ''}" data-count-for="${max}">${v.length} / ${max}</span>`;
    function message() {
      const auth = st.category === 'authentication';
      return html`${auth
          ? ''
          : html`<div class="field"><label class="field__label" for="te-header">Header <span class="faint">optional</span>${counter(st.header, LIMIT.header)}</label><input class="input" id="te-header" name="header" maxlength="${LIMIT.header}" value="${st.header}" placeholder="e.g. Time for your yearly review" data-input="te-text" data-k="header" /></div>`}
        <div class="field"><label class="field__label" for="te-body">Body${counter(st.body, LIMIT.body)}</label>
          <textarea class="textarea te-body" id="te-body" name="body" rows="6" maxlength="${LIMIT.body}" placeholder="${auth ? '{{1}} is your verification code. For your security, do not share this code.' : 'Hi {{1}}, …'}" data-input="te-text" data-k="body">${st.body}</textarea>
          <div class="te-tools"><button type="button" class="btn btn--sm" data-action="te-var">${icon('plus', 14)} Add variable</button><span class="field__hint">Variables are filled in per patient: {{1}}, {{2}}…</span></div></div>
        ${auth
          ? ''
          : html`<div class="field"><label class="field__label" for="te-footer">Footer <span class="faint">optional</span>${counter(st.footer, LIMIT.footer)}</label><input class="input" id="te-footer" name="footer" maxlength="${LIMIT.footer}" value="${st.footer}" placeholder="${st.category === 'marketing' ? 'Reply STOP to opt out' : 'e.g. Riverbend Family Practice'}" data-input="te-text" data-k="footer" /></div>
            <div class="field"><span class="field__label">Quick replies <span class="faint">up to 3</span></span>
              <div class="te-btns">${st.buttons.map(
                (b, i) => html`<div class="te-btn"><span class="te-btn__ico">${icon('reply', 14)}</span><input class="input" name="btn${i}" maxlength="${LIMIT.button}" value="${b}" placeholder="Button ${i + 1}" aria-label="Quick reply ${i + 1}" data-input="te-btn" data-i="${i}" /><button type="button" class="btn btn--ghost btn--icon btn--sm" data-action="te-btn-del" data-i="${i}" aria-label="Remove quick reply ${i + 1}">${icon('x', 15)}</button></div>`,
              )}${st.buttons.length < 3 ? html`<button type="button" class="btn btn--sm btn--ghost te-add" data-action="te-btn-add">${icon('plus', 14)} Add a quick reply</button>` : ''}</div>
              <p class="field__hint">Patients tap these instead of typing, like Confirm or Book a time.</p></div>`}`;
    }

    function vars() {
      const card = R('vars-card');
      card.hidden = !count();
      if (!count()) return '';
      const miss = (i) => st.tried && !String(st.samples[i] || '').trim();
      return html`<div class="fills">${st.params.map(
        (k, i) => html`<div class="fill ${miss(i) ? 'is-missing' : ''}"><mark class="wa-var is-slot fill__tag">{{${i + 1}}}</mark>
          <div class="field"><label class="field__label" for="te-src-${i}">Filled with</label><select class="select" id="te-src-${i}" name="src${i}" data-change="te-src" data-i="${i}">${SOURCES.map((s) => html`<option value="${s}" ${s === k ? 'selected' : ''}>${PARAM_LABELS[s]}</option>`)}</select></div>
          <div class="field"><label class="field__label" for="te-sample-${i}">Example for Meta</label><input class="input" id="te-sample-${i}" name="sample${i}" maxlength="60" value="${st.samples[i] || ''}" placeholder="e.g. ${SAMPLE[k] || 'December 24'}" data-input="te-sample" data-i="${i}" autocomplete="off" /></div>
        </div>`,
      )}</div>`;
    }

    function preview() {
      const tpl = { header: st.header.trim(), body: st.body || ' ', footer: st.footer.trim(), buttons: st.buttons.map((b) => b.trim()).filter(Boolean) };
      const filled = st.samples.some((s) => String(s || '').trim());
      setHTML(
        R('preview'),
        waScreen(
          st.body.trim() ? waMessage(tpl, filled ? st.samples : null, { labels: st.params.map((k) => PARAM_LABELS[k]) }) : html`<p class="wa-screen__empty">${icon('template', 18)} Start writing the body to see the message.</p>`,
          html`<span>${filled ? 'Shown with your examples' : 'Add examples to see real values'}</span>`,
        ),
      );
    }

    function checklist() {
      setHTML(
        R('checks'),
        checks().map(([, label, ok]) => html`<li class="${ok ? 'is-ok' : st.tried ? 'is-bad' : ''}"><span class="checklist__ico">${icon(ok ? 'check' : st.tried ? 'x' : 'clock', 12)}</span>${label}</li>`),
      );
    }

    function counters() {
      for (const [k, max] of [
        ['header', LIMIT.header],
        ['body', LIMIT.body],
        ['footer', LIMIT.footer],
      ]) {
        const el = root.querySelector(`#te-${k}`)?.closest('.field')?.querySelector('.te-count');
        if (!el) continue;
        el.textContent = `${st[k].length} / ${max}`;
        el.classList.toggle('is-near', st[k].length > max * 0.9);
      }
    }

    function paint(which = ['basics', 'message', 'vars']) {
      syncParams();
      for (const w of which) {
        const box = R(w);
        keepInputs(box, () => setHTML(box, { basics, message, vars }[w]()), { values: false });
      }
      preview();
      checklist();
    }

    function header() {
      setHeader({
        title: editing ? `Edit ${src.name}` : src ? `Copy of ${src.name}` : 'New template',
        sub: editing ? 'Fix what Meta flagged, then send it back for review' : 'Meta reviews every template before it can be sent',
        actions: html`<a class="btn btn--ghost" href="#/campaigns/templates">${icon('chevL', 16)} Templates</a>`,
      });
    }

    const touch = () => {
      st.dirty = true;
      syncParams();
      preview();
      checklist();
    };
    const leave = () => {
      st.dirty = false;
      location.hash = '#/campaigns/templates';
    };
    const FIELD = { name: '#te-name', body: '#te-body', footer: '#te-footer', vars: '[data-region="vars"] input' };

    const off = onAll({
      click: {
        'te-cat': (el) => {
          st.category = el.dataset.v;
          if (st.category === 'authentication') {
            st.header = '';
            st.footer = '';
            st.buttons = [];
          }
          st.dirty = true;
          paint();
        },
        'te-var': () => {
          const ta = root.querySelector('#te-body');
          const tag = `{{${count() + 1}}}`;
          const at = ta.selectionStart ?? st.body.length;
          const end = ta.selectionEnd ?? at;
          if (st.body.length + tag.length > LIMIT.body) return toast('The body is at its 1,024-character limit.', { tone: 'warn' });
          st.body = st.body.slice(0, at) + tag + st.body.slice(end);
          ta.value = st.body;
          ta.focus();
          ta.setSelectionRange(at + tag.length, at + tag.length);
          st.dirty = true;
          counters();
          paint(['vars']);
        },
        'te-btn-add': () => {
          if (st.buttons.length >= 3) return;
          st.buttons.push('');
          st.dirty = true;
          paint(['message']);
          root.querySelector(`[name="btn${st.buttons.length - 1}"]`)?.focus();
        },
        'te-btn-del': (el) => {
          st.buttons.splice(Number(el.dataset.i), 1);
          st.dirty = true;
          paint(['message']);
        },
        'te-cancel': async () => {
          if (st.dirty && !(await confirmDialog({ title: 'Discard this template?', text: 'What you wrote will be lost.', confirm: 'Discard', danger: true }))) return;
          leave();
        },
      },
      input: {
        'te-name': (el) => {
          // Type naturally; the name is kept in Meta's format.
          const v = el.value.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '');
          if (v !== el.value) {
            const pos = el.selectionStart - (el.value.length - v.length);
            el.value = v;
            el.setSelectionRange(pos, pos);
          }
          st.name = v;
          touch();
        },
        'te-text': (el) => {
          st[el.dataset.k] = el.value;
          counters();
          const before = st.params.length;
          touch();
          if (el.dataset.k === 'body' && count() !== before) paint(['vars']);
        },
        'te-btn': (el) => {
          st.buttons[Number(el.dataset.i)] = el.value;
          touch();
        },
        'te-sample': (el) => {
          st.samples[Number(el.dataset.i)] = el.value;
          el.closest('.fill')?.classList.remove('is-missing');
          touch();
        },
      },
      change: {
        'te-lang': (el) => {
          st.language = el.value;
          st.dirty = true;
        },
        'te-src': (el) => {
          const i = Number(el.dataset.i);
          st.params[i] = el.value;
          if (!String(st.samples[i] || '').trim() || Object.values(SAMPLE).includes(st.samples[i]) || st.samples[i] === db().clinic.name)
            st.samples[i] = el.value === 'clinic' ? db().clinic.name : SAMPLE[el.value] || '';
          st.dirty = true;
          paint(['vars']);
        },
      },
      submit: {
        'te-submit': () => {
          st.tried = true;
          paint(['vars']);
          const bad = checks().find(([, , ok]) => !ok);
          if (bad) {
            toast(`Before submitting: ${bad[1].charAt(0).toLowerCase()}${bad[1].slice(1)}.`, { tone: 'warn' });
            root.querySelector(FIELD[bad[0]])?.focus();
            return;
          }
          const data = {
            name: st.name.trim(),
            category: st.category,
            language: st.language,
            header: st.header.trim() || undefined,
            body: st.body.trim(),
            footer: st.footer.trim() || undefined,
            buttons: st.buttons.map((b) => b.trim()).filter(Boolean),
            params: [...st.params],
            samples: st.samples.map((s) => String(s).trim()),
          };
          if (editing) {
            if (!templateById(editing.id)) return toast('That template was deleted.', { tone: 'warn' });
            resubmitTemplate(editing.id, data);
          } else submitTemplate(data);
          toast(`${data.name} sent to Meta for review. It usually takes a few minutes.`);
          leave();
        },
      },
    });

    header();
    paint();
    return {
      // Only the name check depends on other data; the form itself is this page's own state.
      refresh: () => checklist(),
      unmount: off,
    };
  },
};
