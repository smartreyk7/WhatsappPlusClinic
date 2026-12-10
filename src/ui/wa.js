// WhatsApp message previews: a template as the patient receives it, and the chat screen
// the composer and the template editor show beside their forms.
import { html } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { now } from '../core/clock.js';
import { time } from '../core/format.js';
import { db } from '../core/store.js';
import { avatar } from '../core/ui.js';

/**
 * One template message. With `vars`, each {{n}} shows the value the patient gets (blank
 * values are flagged); without, each {{n}} shows what fills it ("First name"), titled {{n}}.
 * Quick replies sit on the bubble, under a hairline, as WhatsApp draws them.
 */
export function waMessage(tpl, vars = null, { labels = [], at = null } = {}) {
  const parts = String(tpl?.body || '')
    .split(/(\{\{\d+\}\})/g)
    .map((s) => {
      const m = /^\{\{(\d+)\}\}$/.exec(s);
      if (!m) return s;
      const i = Number(m[1]) - 1;
      if (vars && String(vars[i] ?? '').trim()) return html`<mark class="wa-var">${vars[i]}</mark>`;
      if (vars) return html`<mark class="wa-var is-missing" title="${labels[i] || ''}">{{${m[1]}}}</mark>`;
      return html`<mark class="wa-var is-slot" title="{{${m[1]}}}">${labels[i] || `{{${m[1]}}}`}</mark>`;
    });
  const btns = (tpl?.buttons || []).filter(Boolean);
  return html`<div class="wa-msg ${btns.length ? 'has-btns' : ''}">
    <div class="wa-bubble">${tpl?.header ? html`<b class="wa-bubble__head">${tpl.header}</b>` : ''}${parts}${
      tpl?.footer ? html`<span class="wa-bubble__foot">${tpl.footer}</span>` : ''
    }<div class="wa-bubble__time">${time(at ?? now())}</div></div>
    ${btns.length ? html`<div class="wa-msg__btns">${btns.map((b) => html`<span>${icon('reply', 13)} ${b}</span>`)}</div>` : ''}
  </div>`;
}

/**
 * A chat screen around a message: the clinic's business profile on top, a footer slot below.
 * `day` is the date chip over the first message; pass '' when the messages carry their own.
 */
export function waScreen(message, foot = '', { day = 'Today' } = {}) {
  const name = db().clinic.name;
  return html`<div class="wa-screen">
    <div class="wa-screen__bar">${avatar(name, 'sm', 'clinic')}<div class="wa-screen__who"><b>${name}</b><span>${icon('check', 11)} Business account</span></div></div>
    <div class="wa-preview wa-screen__chat">${day ? html`<span class="wa-screen__day">${day}</span>` : ''}${message}</div>
    ${foot ? html`<div class="wa-screen__foot">${foot}</div>` : ''}
  </div>`;
}
