// Small presentational helpers shared by pages.
import { html } from './dom.js';
import { icon } from './icons.js';
import { initials, hue, time } from './format.js';
import { now } from './clock.js';
import { TAGS, CONSENT, STATUS, LABELS } from '../data/defs.js';

export const pill = (label, tone = 'gray', { dot = false, ico = null, sm = false } = {}) =>
  html`<span class="pill pill--${tone}${sm ? ' pill--sm' : ''}">${dot ? html`<span class="pill__dot"></span>` : ''}${ico ? icon(ico, 12) : ''}${label}</span>`;

export const avatar = (name, size = '', key = name) =>
  html`<span class="av${size ? ` av--${size}` : ''}" style="--h:${hue(key)}" aria-hidden="true">${initials(name)}</span>`;

export const empty = (title, text = '', ico = 'inbox', extra = '') =>
  html`<div class="empty"><span class="empty__ico">${icon(ico, 22)}</span><p class="empty__title">${title}</p>${
    text ? html`<p class="empty__text">${text}</p>` : ''
  }${extra}</div>`;

const TONE_VAR = { indigo: 'var(--primary)', amber: 'var(--now)', green: 'var(--wa)', red: 'var(--red)', sky: 'var(--sky)', violet: 'var(--violet)', teal: 'var(--teal)' };

/** A stat tile. meter (0..1) draws a bar under the note for values that are a share of something. */
export function stat({ label, value, count = '', dec = 0, suffix = '', note = '', ico = null, tone = '', meter = null }) {
  const m = meter == null ? null : Math.max(0, Math.min(1, meter));
  return html`<div class="stat">
    <div class="stat__label">${ico ? html`<span class="stat__ico${tone ? ` is-${tone}` : ''}">${icon(ico, 14)}</span>` : ''}${label}</div>
    <div class="stat__value tnum" data-count="${count}" data-dec="${dec}" data-suffix="${suffix}">${value}</div>
    ${note ? html`<div class="stat__note">${note}</div>` : ''}
    ${m == null ? '' : html`<span class="stat__meter" aria-hidden="true"><i data-meter style="width:${(m * 100).toFixed(1)}%;--m:${TONE_VAR[tone] || 'var(--primary)'}"></i></span>`}
  </div>`;
}

export const statusPill = (a) => pill(STATUS[a.status]?.label || a.status, STATUS[a.status]?.tone || 'gray', { dot: true });
export const consentPill = (p) => pill(CONSENT[p.consent].label, CONSENT[p.consent].tone, { ico: p.consent === 'opted_in' ? 'wa' : p.consent === 'pending' ? 'clock' : 'x' });
export const tagPills = (p, sm = false) => p.tags.map((t) => (TAGS[t] ? pill(TAGS[t].label, TAGS[t].tone, { sm }) : ''));
export const labelPills = (c, sm = true) => c.labels.map((l) => (LABELS[l] ? pill(LABELS[l].label, LABELS[l].tone, { sm }) : ''));

export const ticks = (status) => {
  if (status === 'read') return html`<span class="tick tick--read" title="Read">${icon('checks', 15)}</span>`;
  if (status === 'delivered') return html`<span class="tick" title="Delivered">${icon('checks', 15)}</span>`;
  if (status === 'failed') return html`<span class="tick tick--failed" title="Not delivered">${icon('alert', 13)}</span>`;
  return html`<span class="tick" title="Sent">${icon('check', 14)}</span>`;
};

/** Template body with {{n}} variables highlighted. */
export const templateBody = (body) => {
  const parts = String(body).split(/(\{\{\d+\}\})/g);
  return parts.map((s) => (/^\{\{\d+\}\}$/.test(s) ? html`<mark>${s}</mark>` : s));
};

/** WhatsApp-style bubble used for previews. */
export const bubble = (text, buttons = [], at = null) =>
  html`<div class="wa-bubble">${text}<div class="wa-bubble__time">${time(at ?? now())}</div></div>${
    buttons?.length ? html`<div class="wa-bubble__btns">${buttons.map((b) => html`<span>${icon('reply', 13)} ${b}</span>`)}</div>` : ''
  }`;
