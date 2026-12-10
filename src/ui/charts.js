// Dependency-free SVG/HTML charts. Colours are CSS values so they follow the theme.
import { html, raw, esc } from '../core/dom.js';
import { num } from '../core/format.js';

const r1 = (v) => Math.round(v * 10) / 10;
let gradientId = 0;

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

/** series: [{ name, values, color, dashed?, area? }] */
export function lineChart({ labels, series, height = 230, width = 680, yMax = null, yFmt = (v) => num(v), labelEvery = 1, title = '' }) {
  const pad = { t: 12, r: 14, b: 26, l: 44 };
  const max = yMax ?? niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const x = (i) => r1(pad.l + (labels.length <= 1 ? iw / 2 : (i * iw) / (labels.length - 1)));
  const y = (v) => r1(pad.t + ih - (Math.min(Math.max(v, 0), max) / max) * ih);
  const gid = `lg${++gradientId}`;
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const yy = y(max * f);
      return `<line x1="${pad.l}" x2="${width - pad.r}" y1="${yy}" y2="${yy}"/><text x="${pad.l - 8}" y="${yy + 3.5}" text-anchor="end">${esc(yFmt(max * f))}</text>`;
    })
    .join('');
  const xLabels = labels
    .map((l, i) => (i % labelEvery === 0 || i === labels.length - 1 ? `<text x="${x(i)}" y="${height - 6}" text-anchor="middle">${esc(l)}</text>` : ''))
    .join('');
  const lines = series
    .map((s, si) => {
      const pts = s.values.map((v, i) => [x(i), y(v)]);
      const d = smooth(pts);
      const area =
        si === 0 && s.area !== false
          ? `<path d="${d} L${x(s.values.length - 1)},${pad.t + ih} L${x(0)},${pad.t + ih} Z" fill="url(#${gid})"/>`
          : '';
      const dots =
        s.dots === false
          ? ''
          : pts
              .map(
                ([px, py], i) =>
                  `<circle cx="${px}" cy="${py}" r="3.2" stroke-width="2" style="fill:var(--surface);stroke:${s.color}"><title>${esc(labels[i])}: ${esc(yFmt(s.values[i]))}</title></circle>`,
              )
              .join('');
      return `${area}<path d="${d}" fill="none" stroke-width="2.4" stroke-linecap="round" style="stroke:${s.color}" ${s.dashed ? 'stroke-dasharray="5 5"' : 'data-draw'}/>${dots}`;
    })
    .join('');
  return raw(
    `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${series[0]?.color};stop-opacity:.22"/><stop offset="1" style="stop-color:${series[0]?.color};stop-opacity:0"/></linearGradient></defs><g class="grid">${grid}</g>${lines}${xLabels}</svg>`,
  );
}

export function barChart({ labels, values, height = 220, width = 680, color = 'color-mix(in srgb, var(--primary) 38%, transparent)', highlight = -1, fmt = (v) => num(v), labelEvery = 1, title = '' }) {
  const pad = { t: 20, r: 8, b: 26, l: 40 };
  const max = niceMax(Math.max(1, ...values));
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const step = iw / Math.max(values.length, 1);
  const bw = Math.min(44, step * 0.62);
  const grid = [0, 0.5, 1]
    .map((f) => {
      const yy = r1(pad.t + ih - f * ih);
      return `<line x1="${pad.l}" x2="${width - pad.r}" y1="${yy}" y2="${yy}"/><text x="${pad.l - 8}" y="${yy + 3.5}" text-anchor="end">${esc(fmt(max * f))}</text>`;
    })
    .join('');
  const bars = values
    .map((v, i) => {
      const h = r1((v / max) * ih);
      const bx = r1(pad.l + i * step + (step - bw) / 2);
      const by = r1(pad.t + ih - h);
      const fill = i === highlight ? 'var(--primary)' : color;
      const label = values.length <= 16 ? `<text x="${r1(bx + bw / 2)}" y="${by - 6}" text-anchor="middle">${esc(fmt(v))}</text>` : '';
      return `<rect data-bar x="${bx}" y="${by}" width="${r1(bw)}" height="${Math.max(h, 0)}" rx="4" style="fill:${fill}"><title>${esc(labels[i])}: ${esc(fmt(v))}</title></rect>${label}`;
    })
    .join('');
  const xLabels = labels
    .map((l, i) => (i % labelEvery === 0 ? `<text x="${r1(pad.l + i * step + step / 2)}" y="${height - 6}" text-anchor="middle">${esc(l)}</text>` : ''))
    .join('');
  return raw(`<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}"><g class="grid">${grid}</g>${bars}${xLabels}</svg>`);
}

/** items: [{ label, value, color }] */
export function donut({ items, size = 168, thickness = 24, center = '', sub = '' }) {
  const total = items.reduce((s, i) => s + i.value, 0) || 1;
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const mid = size / 2;
  let offset = 0;
  const segs = items
    .map((it) => {
      const len = (it.value / total) * c;
      const seg = `<circle cx="${mid}" cy="${mid}" r="${r1(r)}" fill="none" stroke-width="${thickness}" stroke-dasharray="${r1(Math.max(len - 2, 0))} ${r1(c)}" stroke-dashoffset="${r1(-offset)}" transform="rotate(-90 ${mid} ${mid})" style="stroke:${it.color}"><title>${esc(it.label)}: ${esc(num(it.value))}</title></circle>`;
      offset += len;
      return seg;
    })
    .join('');
  return raw(
    `<svg class="chart" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" style="width:${size}px;flex:none" role="img" aria-label="${esc(sub)}"><circle cx="${mid}" cy="${mid}" r="${r1(r)}" fill="none" stroke-width="${thickness}" style="stroke:var(--surface-3)"/>${segs}<text x="50%" y="49%" text-anchor="middle" style="font-size:22px;font-weight:800;fill:var(--ink)">${esc(center)}</text><text x="50%" y="62%" text-anchor="middle">${esc(sub)}</text></svg>`,
  );
}

export function heatmap({ rows, cols, values, fmt = (v) => num(v) }) {
  const max = Math.max(1, ...values.flat());
  return html`<div class="heat" style="--cols:${cols.length}">
    <span></span>${cols.map((c) => html`<span class="heat__col">${c}</span>`)}
    ${rows.map(
      (r, i) =>
        html`<span class="heat__row">${r}</span>${values[i].map(
          (v, j) => html`<span class="heat__cell" style="--a:${(0.06 + (v / max) * 0.94).toFixed(2)}" title="${r} ${cols[j]}: ${fmt(v)}"></span>`,
        )}`,
    )}
  </div>`;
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
