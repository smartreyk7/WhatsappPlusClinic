// Dependency-free SVG/HTML charts. Colours are CSS values so they follow the theme.
// SVG charts are drawn at the pixel size of their box, so text keeps its size at any width.
// Any element with data-tip shows the shared hover read-out (see "Hover read-out" below).
import { html, raw, esc } from '../core/dom.js';
import { num } from '../core/format.js';

const r1 = (v) => Math.round(v * 10) / 10;
let uid = 0;

export function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

function smooth(pts) {
  if (!pts.length) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const t = 0.16;
    const c1 = [r1(p1[0] + (p2[0] - p0[0]) * t), r1(p1[1] + (p2[1] - p0[1]) * t)];
    const c2 = [r1(p2[0] - (p3[0] - p1[0]) * t), r1(p2[1] - (p3[1] - p1[1]) * t)];
    d += ` C${c1} ${c2} ${p2}`;
  }
  return d;
}

/** How many x labels fit: every nth one, counted back from the last so the latest always shows. */
export const labelStep = (count, width, room = 64) => Math.max(1, Math.ceil(count / Math.max(2, Math.floor(width / room))));

// ---- Hover read-out ------------------------------------------------------------------
// data-tip holds JSON from tip(): a title and rows of [colour, value, label]. Values lead,
// labels follow; rows are keyed by a short line (lines) or a small box (bars and cells).
// Text goes in with textContent, never as HTML.

export const tip = (title, rows = [], key = 'line') =>
  JSON.stringify({ t: title, k: key, rows: rows.map(([c, v, l]) => ({ c: c || '', v: String(v ?? ''), l: String(l ?? '') })) });

let tipEl = null;
let tipFor = null;

function fillTip(src) {
  let d;
  try {
    d = JSON.parse(src.dataset.tip);
  } catch {
    return false;
  }
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'chart-tip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
  }
  tipEl.replaceChildren();
  if (d.t) {
    const t = document.createElement('div');
    t.className = 'chart-tip__title';
    t.textContent = d.t;
    tipEl.append(t);
  }
  for (const r of d.rows || []) {
    const row = document.createElement('div');
    row.className = 'chart-tip__row';
    const k = document.createElement('i');
    k.className = `chart-tip__key is-${d.k === 'box' ? 'box' : 'line'}${r.c ? '' : ' is-none'}`;
    if (r.c) k.style.setProperty('--k', r.c);
    const v = document.createElement('b');
    v.textContent = r.v;
    const l = document.createElement('span');
    l.textContent = r.l;
    row.append(k, v, l);
    tipEl.append(row);
  }
  tipFor = src;
  tipEl.classList.add('is-on');
  return true;
}
function placeTip(x, y) {
  const w = tipEl.offsetWidth;
  const h = tipEl.offsetHeight;
  let left = x + 14;
  if (left + w > window.innerWidth - 8) left = x - w - 14;
  left = Math.max(8, left);
  let top = y - h - 12;
  if (top < 8) top = y + 20;
  tipEl.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}
function hideTip() {
  tipFor = null;
  tipEl?.classList.remove('is-on');
}
const tipTarget = (e) => (e.target instanceof Element ? e.target.closest('[data-tip]') : null);

if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      const t = tipTarget(e);
      if (!t) return tipFor && hideTip();
      if (t !== tipFor && !fillTip(t)) return;
      placeTip(e.clientX, e.clientY);
    },
    { passive: true },
  );
  // On a touch screen a tap on a mark reads it out; a tap anywhere else puts it away.
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch') return;
      const t = tipTarget(e);
      if (!t) return hideTip();
      if (fillTip(t)) placeTip(e.clientX, e.clientY);
    },
    { passive: true },
  );
  document.addEventListener('focusin', (e) => {
    const t = tipTarget(e);
    if (!t || !fillTip(t)) return;
    const r = t.getBoundingClientRect();
    placeTip(r.left + r.width / 2, r.top);
  });
  document.addEventListener('focusout', hideTip);
  document.documentElement.addEventListener('pointerleave', hideTip);
  window.addEventListener('scroll', hideTip, { passive: true, capture: true });
  window.addEventListener('hashchange', hideTip);
}

// ---- Line chart ----------------------------------------------------------------------

/**
 * series: [{ name, values, color, area?, dots?, tip?(i) }]; tip returns the value, or [value, label] to replace the name.
 * Hovering anywhere over a week finds it: a hairline marks it and the read-out lists every series.
 * endLabels writes each line's last value at its end, unless two ends sit too close to read.
 */
export function lineChart({ labels, series, height = 230, width = 680, yMax = null, yFmt = (v) => num(v), labelEvery = 1, title = '', tipTitle = null, endLabels = false, hover = true }) {
  const pad = { t: 14, r: endLabels ? 50 : 14, b: 26, l: 44 };
  const max = yMax ?? niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const n = labels.length;
  const x = (i) => r1(pad.l + (n <= 1 ? iw / 2 : (i * iw) / (n - 1)));
  const y = (v) => r1(pad.t + ih - (Math.min(Math.max(v, 0), max) / max) * ih);
  const id = `lc${++uid}`;
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const yy = y(max * f);
      return `<line x1="${pad.l}" x2="${width - pad.r}" y1="${yy}" y2="${yy}"/><text x="${pad.l - 8}" y="${yy + 3.5}" text-anchor="end">${esc(yFmt(max * f))}</text>`;
    })
    .join('');
  const xLabels = labels
    // Without end labels the last point sits at the edge: end its label there so it isn't cut off.
    .map((l, i) => ((n - 1 - i) % labelEvery === 0 ? `<text x="${x(i)}" y="${height - 6}" text-anchor="${i === n - 1 && n > 1 && !endLabels ? 'end' : 'middle'}">${esc(l)}</text>` : ''))
    .join('');
  const defs = [];
  const lines = series
    .map((s, si) => {
      const pts = s.values.map((v, i) => [x(i), y(v)]);
      const d = smooth(pts);
      let area = '';
      if (si === 0 && s.area !== false && pts.length) {
        defs.push(
          `<linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${s.color};stop-opacity:.14"/><stop offset="1" style="stop-color:${s.color};stop-opacity:.02"/></linearGradient>`,
        );
        area = `<path d="${d} L${x(pts.length - 1)},${pad.t + ih} L${x(0)},${pad.t + ih} Z" style="fill:url(#${id}a)"/>`;
      }
      const dots = s.dots === false ? '' : pts.map(([px, py]) => `<circle class="ch-dot" cx="${px}" cy="${py}" r="4" style="fill:${s.color}"/>`).join('');
      return `${area}<path d="${d}" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="stroke:${s.color}" ${s.dashed ? 'stroke-dasharray="5 5"' : 'data-draw'}/>${dots}`;
    })
    .join('');

  let ends = '';
  if (endLabels && n) {
    const ys = series.map((s) => y(s.values[n - 1] ?? 0));
    const apart = ys.every((a, i) => ys.every((b, j) => i === j || Math.abs(a - b) >= 13));
    if (apart) ends = series.map((s, i) => `<text class="ch-end" x="${x(n - 1) + 9}" y="${ys[i] + 4}">${esc(yFmt(s.values[n - 1] ?? 0))}</text>`).join('');
  }

  let cols = '';
  if (hover && n) {
    const half = n <= 1 ? iw / 2 : iw / (n - 1) / 2;
    cols = labels
      .map((l, i) => {
        const left = Math.max(pad.l - 6, x(i) - half);
        const right = Math.min(width - pad.r + 6, x(i) + half);
        const rows = series.map((s) => {
          const t = s.tip ? s.tip(i) : yFmt(s.values[i]);
          return Array.isArray(t) ? [s.color, t[0], t[1]] : [s.color, t, s.name];
        });
        return `<g class="ch-col"><line class="ch-guide" x1="${x(i)}" x2="${x(i)}" y1="${pad.t}" y2="${pad.t + ih}"/>${series
          .map((s) => `<circle class="ch-focus" cx="${x(i)}" cy="${y(s.values[i])}" r="5" style="fill:${s.color}"/>`)
          .join('')}<rect class="ch-hit" x="${r1(left)}" y="${pad.t}" width="${r1(right - left)}" height="${ih}" data-tip="${esc(tip(tipTitle ? tipTitle(i) : l, rows))}"/></g>`;
      })
      .join('');
  }
  return raw(
    `<svg class="chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(title)}"><defs>${defs.join('')}</defs><g class="grid">${grid}</g>${lines}${xLabels}${ends}${cols}</svg>`,
  );
}

// ---- Stacked columns -------------------------------------------------------------------

/** A column whose top corners are rounded and whose foot stays square on the baseline. */
function topRounded(x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, h, w / 2));
  return `M${r1(x)},${r1(y + h)}V${r1(y + rr)}A${rr},${rr} 0 0 1 ${r1(x + rr)},${r1(y)}H${r1(x + w - rr)}A${rr},${rr} 0 0 1 ${r1(x + w)},${r1(y + rr)}V${r1(y + h)}Z`;
}

/**
 * One column per label, stacked bottom-up from series: [{ name, values, color, hatch? }].
 * Columns are at most 24px wide; 2px of surface separates the parts and only the top part is rounded.
 * `strong` marks one column (the current week) in the x labels. tipRows(i) fills the read-out.
 */
export function columns({ labels, series, width = 680, height = 230, yFmt = (v) => num(v), labelEvery = 1, title = '', tipTitle = null, tipRows = null, strong = -1 }) {
  const pad = { t: 12, r: 8, b: 26, l: 40 };
  const n = labels.length;
  const totals = labels.map((_, i) => series.reduce((s, se) => s + (se.values[i] || 0), 0));
  const max = niceMax(Math.max(1, ...totals));
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const step = iw / Math.max(n, 1);
  const bw = Math.min(24, Math.max(4, step * 0.56));
  const base = pad.t + ih;
  const h = (v) => (v / max) * ih;
  const id = `cl${++uid}`;
  const defs = series
    .map((s, si) =>
      s.hatch
        ? `<pattern id="${id}h${si}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" style="fill:${s.color}"/><rect width="2" height="6" style="fill:${s.hatch}"/></pattern>`
        : '',
    )
    .join('');
  const grid = [0, 0.5, 1]
    .map((f) => {
      const yy = r1(base - f * ih);
      return `<line x1="${pad.l}" x2="${width - pad.r}" y1="${yy}" y2="${yy}"/><text x="${pad.l - 8}" y="${yy + 3.5}" text-anchor="end">${esc(yFmt(max * f))}</text>`;
    })
    .join('');
  const cols = labels
    .map((l, i) => {
      const parts = series.map((s, si) => [s, si, s.values[i] || 0]).filter(([, , v]) => v > 0);
      const bx = pad.l + i * step + (step - bw) / 2;
      let acc = 0;
      const segs = parts
        .map(([s, si, v], k) => {
          const top = base - h(acc + v);
          const foot = base - h(acc) - (k ? 2 : 0); // 2px of surface between parts
          acc += v;
          const hh = Math.max(1, foot - top);
          const fill = s.hatch ? `url(#${id}h${si})` : s.color;
          return k === parts.length - 1
            ? `<path d="${topRounded(bx, top, bw, hh, 4)}" style="fill:${fill}"/>`
            : `<rect x="${r1(bx)}" y="${r1(top)}" width="${r1(bw)}" height="${r1(hh)}" style="fill:${fill}"/>`;
        })
        .join('');
      const rows = tipRows ? tipRows(i) : series.map((s) => [s.color, yFmt(s.values[i] || 0), s.name]);
      return `<g class="cl-col${i === strong ? ' is-strong' : ''}"><rect class="cl-band" x="${r1(pad.l + i * step + 1)}" y="${pad.t}" width="${r1(step - 2)}" height="${ih}" rx="6"/><g data-bar>${segs}</g><rect class="ch-hit" x="${r1(
        pad.l + i * step,
      )}" y="${pad.t}" width="${r1(step)}" height="${ih}" data-tip="${esc(tip(tipTitle ? tipTitle(i) : l, rows, 'box'))}"/></g>`;
    })
    .join('');
  const xLabels = labels
    .map((l, i) =>
      (n - 1 - i) % labelEvery === 0 || i === strong
        ? // The last label ends at its column's right edge, so a wide one stays inside the chart.
          `<text x="${r1(pad.l + i * step + (i === n - 1 ? step : step / 2))}" y="${height - 6}" text-anchor="${i === n - 1 ? 'end' : 'middle'}"${i === strong ? ' class="is-strong"' : ''}>${esc(l)}</text>`
        : '',
    )
    .join('');
  return raw(
    `<svg class="chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(title)}"><defs>${defs}</defs><g class="grid">${grid}</g>${cols}${xLabels}</svg>`,
  );
}

// ---- Heatmap ----------------------------------------------------------------------------

/** Five steps of one hue, lightest to darkest. The legend shows the same steps. */
export const HEAT_STEPS = [0.14, 0.32, 0.52, 0.72, 0.94];
export const heatStep = (v, max) => (v > 0 ? HEAT_STEPS[Math.min(4, Math.floor((v / Math.max(1, max)) * 5))] : 0.05);

/** cells[r][c] = { v, closed?, tip, marks?: ['top', 'now'] } */
export function heatmap({ rows, cols, cells, label = '' }) {
  const max = Math.max(1, ...cells.flat().map((c) => (c.closed ? 0 : c.v)));
  return html`<div class="heat" style="--cols:${cols.length}" role="img" aria-label="${label}">
    <span></span>${cols.map((c) => html`<span class="heat__col">${c}</span>`)}
    ${rows.map(
      (r, i) =>
        html`<span class="heat__row">${r}</span>${cells[i].map((c) =>
          c.closed
            ? html`<span class="heat__cell is-closed" data-tip="${c.tip}"></span>`
            : html`<span class="heat__cell ${(c.marks || []).map((m) => `is-${m}`).join(' ')}" style="--a:${heatStep(c.v, max)}" data-tip="${c.tip}"></span>`,
        )}`,
    )}
  </div>`;
}

// ---- Bars as HTML -----------------------------------------------------------------------

/** A thin bar split into parts, 2px of surface between them. parts: [{ value, color, tip }] */
export function segBar(parts, label = '') {
  return html`<div class="segbar" role="img" aria-label="${label}">${parts
    .filter((p) => p.value > 0)
    .map((p) => html`<span class="segbar__part" style="flex:${p.value} 1 0;--c:${p.color}" data-tip="${p.tip || ''}"></span>`)}</div>`;
}

/** items: [{ label, value, sub?, color? }] */
export function hbars(items, { fmt = (v) => num(v), max = null } = {}) {
  const m = max ?? Math.max(1, ...items.map((i) => i.value));
  return html`<div class="hbars">
    ${items.map(
      (i) => html`<div class="hbar">
        <div class="hbar__top"><span>${i.label}</span><span class="tnum">${fmt(i.value)}${i.sub ? html` <span class="muted">${i.sub}</span>` : ''}</span></div>
        <div class="hbar__track"><span class="hbar__fill" data-fill style="width:${((i.value / m) * 100).toFixed(1)}%;background:${i.color || 'var(--primary)'}"></span></div>
      </div>`,
    )}
  </div>`;
}
