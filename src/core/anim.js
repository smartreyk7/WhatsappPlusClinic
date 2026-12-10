import { gsap } from 'gsap';

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Staggered entrance for every [data-anim] block inside root. */
export function enter(root) {
  const els = root.querySelectorAll('[data-anim]');
  if (!els.length || reduced()) return;
  gsap.fromTo(
    els,
    { opacity: 0, y: 14 },
    { opacity: 1, y: 0, duration: 0.5, ease: 'power3.out', stagger: 0.05, clearProps: 'opacity,transform' },
  );
}

/** Count numbers up from zero: <b data-count="42" data-dec="1" data-suffix="%">. */
export function countUp(root) {
  root.querySelectorAll('[data-count]').forEach((el) => {
    if (el.dataset.count === '') return;
    const end = Number(el.dataset.count);
    const dec = Number(el.dataset.dec || 0);
    const suffix = el.dataset.suffix || '';
    if (!Number.isFinite(end) || reduced()) return;
    const show = (v) => {
      el.textContent = v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suffix;
    };
    const o = { v: 0 };
    gsap.to(o, { v: end, duration: 0.9, ease: 'power2.out', onUpdate: () => show(o.v), onComplete: () => show(end) });
  });
}

export function popIn(el, from = { y: 8, scale: 0.98 }) {
  if (!el || reduced()) return;
  gsap.fromTo(
    el,
    { opacity: 0, ...from },
    { opacity: 1, x: 0, y: 0, scale: 1, duration: 0.3, ease: 'power3.out', clearProps: 'opacity,transform' },
  );
}

export function popOut(el, to = { y: 6, scale: 0.98 }) {
  return new Promise((resolve) => {
    if (!el || reduced()) return resolve();
    gsap.to(el, { opacity: 0, ...to, duration: 0.18, ease: 'power2.in', onComplete: resolve });
  });
}

export function fade(el, to) {
  return new Promise((resolve) => {
    if (!el || reduced()) return resolve();
    gsap.fromTo(el, { opacity: to ? 0 : 1 }, { opacity: to, duration: 0.2, ease: 'power1.out', onComplete: resolve });
  });
}

/** Grow chart marks: bars ([data-bar]), horizontal fills ([data-fill]) and lines ([data-draw]). */
export function growCharts(root) {
  if (reduced()) return;
  const bars = root.querySelectorAll('[data-bar]');
  if (bars.length) gsap.from(bars, { scaleY: 0, transformOrigin: '50% 100%', duration: 0.6, ease: 'power3.out', stagger: 0.012 });
  const fills = root.querySelectorAll('[data-fill]');
  if (fills.length) gsap.from(fills, { scaleX: 0, transformOrigin: '0% 50%', duration: 0.7, ease: 'power3.out', stagger: 0.03 });
  root.querySelectorAll('[data-draw]').forEach((p) => {
    const len = p.getTotalLength?.() || 0;
    if (!len) return;
    gsap.fromTo(
      p,
      { strokeDasharray: len, strokeDashoffset: len },
      { strokeDashoffset: 0, duration: 1.1, ease: 'power2.out', clearProps: 'strokeDasharray,strokeDashoffset' },
    );
  });
}
