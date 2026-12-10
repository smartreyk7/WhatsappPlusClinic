import { gsap } from 'gsap';

export const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let entered = false;

/**
 * Page entrance, one sequence per page: the head settles, stat tiles rise in turn and their meters
 * fill, then the content follows. The very first load also deals the patient-flow tickets into
 * their lanes. Later page changes use the same order but shorter, so navigation stays quick.
 */
export function enter(root) {
  const first = !entered;
  entered = true;
  if (reduced()) return;
  const head = document.querySelector('.page-head:not([hidden])');
  const tiles = root.querySelectorAll('.stats > .stat');
  const blocks = [...root.querySelectorAll(':scope > [data-anim], :scope > * > [data-anim], :scope > * > * > [data-anim]')].filter((el) => !el.classList.contains('stats'));
  const k = first ? 1 : 0.7;
  const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
  if (head) tl.fromTo(head, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.4 * k, clearProps: 'opacity,transform' }, 0);
  if (tiles.length) tl.fromTo(tiles, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.5 * k, stagger: 0.06 * k, clearProps: 'opacity,transform' }, 0.05);
  const meters = root.querySelectorAll('[data-meter]');
  if (meters.length) tl.fromTo(meters, { scaleX: 0 }, { scaleX: 1, duration: 0.9, ease: 'power2.out', stagger: 0.06, clearProps: 'transform' }, 0.25 * k);
  if (blocks.length) tl.fromTo(blocks, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.55 * k, stagger: 0.07 * k, clearProps: 'opacity,transform' }, 0.16 * k);
  if (!blocks.length && !tiles.length) tl.fromTo(root, { opacity: 0 }, { opacity: 1, duration: 0.2, clearProps: 'opacity' }, 0);
  if (first) {
    const tickets = root.querySelectorAll('.lane .ticket');
    if (tickets.length) tl.fromTo(tickets, { opacity: 0, y: 10, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 0.45, stagger: { each: 0.022, from: 'start' }, clearProps: 'opacity,transform' }, 0.35);
  }
}

/**
 * A ticket that changed lane travels from where it was to where it now is, then flashes once
 * so the eye lands on it. from is the old getBoundingClientRect().
 */
export function travel(el, from) {
  if (!el || reduced()) return;
  const to = el.getBoundingClientRect();
  if (!from || (!to.width && !to.height)) {
    gsap.fromTo(el, { opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1, duration: 0.3, ease: 'power3.out', clearProps: 'opacity,transform' });
    return;
  }
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  el.classList.add('is-travelling');
  gsap
    .timeline({ onComplete: () => el.classList.remove('is-travelling') })
    .fromTo(el, { x: dx, y: dy, rotate: dx > 0 ? 2 : -2 }, { x: 0, y: 0, rotate: 0, duration: 0.6, ease: 'power3.inOut', clearProps: 'transform' })
    .fromTo(el, { '--flash': 1 }, { '--flash': 0, duration: 1.1, ease: 'power2.out' }, 0.45);
}

/**
 * Re-render a list and let rows that moved glide to their new place (FLIP).
 * rows: selector for the rows inside container; key: data attribute naming each row.
 */
export function flipList(container, rows, key, render) {
  if (!container || reduced()) return render();
  const before = new Map([...container.querySelectorAll(rows)].map((el) => [el.dataset[key], el.getBoundingClientRect().top]));
  render();
  if (!before.size) return;
  for (const el of container.querySelectorAll(rows)) {
    const was = before.get(el.dataset[key]);
    if (was == null) {
      gsap.fromTo(el, { opacity: 0, y: -8 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power3.out', clearProps: 'opacity,transform' });
      continue;
    }
    const dy = was - el.getBoundingClientRect().top;
    if (Math.abs(dy) > 2) gsap.fromTo(el, { y: dy }, { y: 0, duration: 0.5, ease: 'power3.inOut', clearProps: 'transform' });
  }
}

/** Items appear in turn, rising a little: for opening a conversation and the like. */
export function rise(els, { y = 8, stagger = 0.025, duration = 0.38, delay = 0 } = {}) {
  const list = [...(els || [])];
  if (!list.length || reduced()) return;
  gsap.fromTo(list, { opacity: 0, y }, { opacity: 1, y: 0, duration, stagger, delay, ease: 'power3.out', clearProps: 'opacity,transform' });
}

/** A message that was just sent or received grows out of its own corner. */
export function bubbleIn(el, out) {
  if (!el || reduced()) return;
  gsap.fromTo(
    el,
    { opacity: 0, scale: 0.9, y: 10, transformOrigin: out ? '100% 100%' : '0% 100%' },
    { opacity: 1, scale: 1, y: 0, duration: 0.42, ease: 'back.out(1.6)', clearProps: 'opacity,transform,transformOrigin' },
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
