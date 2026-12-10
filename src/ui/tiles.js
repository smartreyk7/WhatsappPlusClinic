// Dashboard grid for pages people arrange themselves (Today).
// Cards sit on a 12-column grid measured in short row units. In arrange mode a card can be
// dragged somewhere else, or resized from its right edge, bottom edge or corner, and the other
// cards float up around it. Layouts are saved per page in localStorage, apart from the demo
// data, so a data reset keeps them.
import { gsap } from 'gsap';
import { reduced } from '../core/anim.js';

export const COLS = 12;
export const ROW = 12; // px per height unit; the 18px gap between cards is part of each tile
const GAP = 18;
const MAX_H = 90;
const KEY = 'wpp:layout:v1';
const STACK_BELOW = 760; // grid width under which cards stack in the saved order

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const byPos = (a, b) => a.y - b.y || a.x - b.x;
const copy = (items) => items.map((it) => ({ ...it }));
const sameLayout = (a, b) => JSON.stringify(copy(a).sort(byPos)) === JSON.stringify(copy(b).sort(byPos));

/**
 * Gravity: every card moves up as far as it can. `fixed` keeps its place and the others flow
 * around it: a card it lands on first slides sideways into free room on the same row, and only
 * drops below when there is none. With `minW` (used while resizing) that card may also give up
 * width, down to its minimum, so the two share the row.
 */
export function compact(items, fixed = null, { minW = null } = {}) {
  const placed = fixed ? [fixed] : [];
  for (const it of items.filter((i) => i !== fixed).sort(byPos)) {
    if (fixed && overlaps(it, fixed)) {
      const waiting = items.filter((o) => o !== it && !placed.includes(o));
      const clear = (c) => !placed.some((p) => overlaps(c, p)) && !waiting.some((o) => overlaps(c, o));
      const slot = (w) => [...Array(COLS - w + 1).keys()].sort((a, b) => Math.abs(a - it.x) - Math.abs(b - it.x)).find((cx) => clear({ ...it, x: cx, w }));
      const floor = minW ? Math.min(it.w, minW(it.id)) : it.w;
      for (let w = it.w; w >= floor; w--) {
        const x = slot(w);
        if (x !== undefined) {
          Object.assign(it, { x, w });
          break;
        }
      }
    }
    while (it.y > 0 && !placed.some((p) => overlaps({ ...it, y: it.y - 1 }, p))) it.y--;
    while (placed.some((p) => overlaps(it, p))) it.y++;
    placed.push(it);
  }
  return items;
}

function readAll() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
}
function writeAll(all) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage blocked: the layout lasts for this visit */
  }
}

/**
 * grid: the element holding `.tile[data-tile]` children.
 * defs: [{ id, label, x, y, w, h, minW, minH }] in grid units; the x/y/w/h are the default layout.
 * onMode(mode): 'grid' or 'stack', when the width crosses the threshold.
 * onEdit(editing): arrange mode turned on or off.
 */
export function tiles(grid, { page, defs, onMode = () => {}, onEdit = () => {} }) {
  const spec = new Map(defs.map((d) => [d.id, d]));
  const minW = (id) => spec.get(id).minW;
  const els = new Map([...grid.querySelectorAll(':scope > .tile')].map((el) => [el.dataset.tile, el]));
  const defaults = () => compact(defs.map(({ id, x, y, w, h }) => ({ id, x, y, w, h })));
  const fit = (it) => {
    const d = spec.get(it.id);
    it.w = clamp(Math.round(it.w), d.minW, COLS);
    it.x = clamp(Math.round(it.x), 0, COLS - it.w);
    it.h = clamp(Math.round(it.h), d.minH, MAX_H);
    it.y = Math.max(0, Math.round(it.y));
    return it;
  };

  // Saved layouts keep their cards; a card added since goes to the bottom, unknown ones are dropped.
  function load() {
    const saved = readAll()[page];
    if (!Array.isArray(saved)) return defaults();
    const ok = new Map(
      saved.filter((s) => s && spec.has(s.id) && [s.x, s.y, s.w, s.h].every(Number.isFinite)).map((s) => [s.id, { id: s.id, x: s.x, y: s.y, w: s.w, h: s.h }]),
    );
    return compact(defs.map((d) => fit(ok.get(d.id) || { id: d.id, x: d.x, y: 9999 + d.y, w: d.w, h: d.h })));
  }

  let layout = load();
  let editing = false;
  let snapshot = null;
  let mode = null;
  let op = null;
  let raf = 0;

  // Arrange-mode furniture: a shield over each card (so its buttons don't fire), resize handles,
  // a placeholder for the target spot, a size readout while resizing, and a live region.
  for (const el of els.values()) {
    el.insertAdjacentHTML(
      'beforeend',
      '<div class="tile__shield" aria-hidden="true"><span class="tile__grip"></span></div>' +
        '<span class="tile__rs tile__rs--e" data-dir="e" aria-hidden="true" title="Drag to change the width. Double-click to fit."></span>' +
        '<span class="tile__rs tile__rs--s" data-dir="s" aria-hidden="true" title="Drag to change the height. Double-click to fit the content."></span>' +
        '<span class="tile__rs tile__rs--se" data-dir="se" aria-hidden="true" title="Drag to resize. Double-click to fit the content."></span>',
    );
  }
  grid.insertAdjacentHTML('afterbegin', '<div class="tile-ph" hidden></div><div class="tile-size" hidden><span></span></div><p class="sr-only" aria-live="polite" data-tiles-live></p>');
  const ph = grid.querySelector('.tile-ph');
  const sizer = grid.querySelector('.tile-size');
  const live = grid.querySelector('[data-tiles-live]');
  const say = (text) => (live.textContent = text);
  const describe = (it) => `${spec.get(it.id).label}: column ${it.x + 1}, ${it.w} of ${COLS} columns wide, ${it.h * ROW - GAP} pixels tall`;

  const area = (el, it) => {
    el.style.gridColumn = `${it.x + 1} / span ${it.w}`;
    el.style.gridRow = `${it.y + 1} / span ${it.h}`;
  };

  /** Put cards in their cells. With animate, cards that moved glide from where they were. */
  function place(items, { animate = false, skip = null } = {}) {
    const motion = animate && !reduced() && mode === 'grid';
    const before = new Map();
    if (motion) {
      for (const el of els.values()) {
        if (el === skip) continue;
        before.set(el, el.getBoundingClientRect());
        gsap.killTweensOf(el, 'x,y');
        gsap.set(el, { x: 0, y: 0 });
      }
    }
    for (const it of items) if (els.has(it.id)) area(els.get(it.id), it);
    for (const [el, a] of before) {
      const b = el.getBoundingClientRect();
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      if (Math.abs(dx) + Math.abs(dy) > 1) gsap.fromTo(el, { x: dx, y: dy }, { x: 0, y: 0, duration: 0.32, ease: 'power3.out', clearProps: 'transform' });
    }
  }

  /** DOM order follows the layout, so tabbing and the stacked phone view read top to bottom. */
  function reorder() {
    for (const it of copy(layout).sort(byPos)) {
      const el = els.get(it.id);
      if (el) grid.appendChild(el);
    }
  }

  function setMode() {
    const next = grid.clientWidth < STACK_BELOW ? 'stack' : 'grid';
    if (next === mode) return;
    mode = next;
    grid.classList.toggle('is-grid', mode === 'grid');
    grid.classList.toggle('is-stacked', mode === 'stack');
    if (mode === 'stack' && editing) stop(true);
    onMode(mode);
  }

  // ---- Arrange mode ------------------------------------------------------------------
  function start() {
    if (editing || mode !== 'grid') return;
    editing = true;
    snapshot = copy(layout);
    // Finish the page entrance if it is still playing, so every card is fully there to move.
    const all = [...els.values()];
    gsap.killTweensOf(all);
    gsap.set(all, { clearProps: 'opacity,transform' });
    grid.classList.add('is-editing');
    for (const [id, el] of els) {
      el.tabIndex = 0;
      el.setAttribute('aria-roledescription', 'movable card');
      el.setAttribute('aria-label', `${spec.get(id).label}. Arrow keys move it; Shift and arrow keys resize it.`);
    }
    onEdit(true);
  }
  function stop(keep = true) {
    if (!editing) return;
    if (op) {
      endOp();
      op = null;
    }
    editing = false;
    if (keep) save();
    else {
      layout = snapshot;
      place(layout, { animate: true });
    }
    snapshot = null;
    grid.classList.remove('is-editing');
    for (const el of els.values()) {
      el.removeAttribute('tabindex');
      el.removeAttribute('aria-roledescription');
      el.removeAttribute('aria-label');
    }
    reorder();
    onEdit(false);
  }
  function save() {
    const all = readAll();
    if (sameLayout(layout, defaults())) delete all[page];
    else all[page] = layout.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));
    writeAll(all);
  }
  function reset() {
    layout = defaults();
    place(layout, { animate: true });
    say('Cards are back in their default places.');
    if (!editing) {
      save();
      reorder();
    }
  }
  const isDefault = () => sameLayout(layout, defaults());

  /** Height that shows everything in the card, from a measurement with the card left to grow. */
  function fitHeight(id) {
    const el = els.get(id);
    el.classList.add('is-measuring');
    const natural = el.firstElementChild.getBoundingClientRect().height;
    el.classList.remove('is-measuring');
    const work = copy(layout);
    const me = work.find((i) => i.id === id);
    me.h = clamp(Math.ceil((natural + GAP) / ROW), spec.get(id).minH, MAX_H);
    layout = compact(compact(work, me));
    place(layout, { animate: true });
    say(describe(me));
  }

  // ---- Pointer: drag to move, drag a handle to resize --------------------------------
  function down(e) {
    if (!editing || op || e.button !== 0) return;
    const handle = e.target.closest('.tile__rs');
    if (!handle && !e.target.closest('.tile__shield')) return;
    const el = e.target.closest('.tile');
    e.preventDefault();
    el.focus({ preventScroll: true });
    const base = copy(layout);
    const it = base.find((i) => i.id === el.dataset.tile);
    const r = el.getBoundingClientRect();
    op = {
      kind: handle ? 'size' : 'move',
      dir: handle?.dataset.dir || '',
      el,
      base,
      it: { ...it },
      cur: it,
      work: base,
      grabX: e.clientX - r.left,
      grabY: e.clientY - r.top,
      px: e.clientX,
      py: e.clientY,
      key: '',
      moved: false,
    };
    gsap.killTweensOf(el, 'x,y');
    gsap.set(el, { x: 0, y: 0 });
    el.classList.add(op.kind === 'move' ? 'is-lifted' : 'is-sizing');
    grid.classList.add('is-busy');
    area(ph, it);
    ph.hidden = false;
    window.addEventListener('pointermove', moveOp);
    window.addEventListener('pointerup', upOp);
    window.addEventListener('pointercancel', upOp);
    raf = requestAnimationFrame(autoScroll);
  }
  function moveOp(e) {
    if (!op) return;
    op.px = e.clientX;
    op.py = e.clientY;
    op.moved = true;
    update();
  }
  function update() {
    const g = grid.getBoundingClientRect();
    const step = (g.width + GAP) / COLS;
    const d = spec.get(op.it.id);
    const t = { ...op.it };
    let left;
    let top;
    if (op.kind === 'move') {
      left = op.px - g.left - op.grabX;
      top = op.py - g.top - op.grabY;
      t.x = clamp(Math.round(left / step), 0, COLS - t.w);
      t.y = Math.max(0, Math.round(top / ROW));
    } else {
      const x0 = t.x * step;
      const y0 = op.cur.y * ROW;
      const wPx = op.dir.includes('e') ? Math.max(40, op.px - g.left - x0) : t.w * step - GAP;
      const hPx = op.dir.includes('s') ? Math.max(40, op.py - g.top - y0) : t.h * ROW - GAP;
      if (op.dir.includes('e')) t.w = clamp(Math.round((wPx + GAP) / step), d.minW, COLS - t.x);
      if (op.dir.includes('s')) t.h = clamp(Math.round((hPx + GAP) / ROW), d.minH, MAX_H);
      // The outline follows the pointer exactly; the card snaps to whole grid steps.
      Object.assign(sizer.style, { left: `${x0}px`, top: `${y0}px`, width: `${wPx}px`, height: `${hPx}px` });
      sizer.hidden = false;
      sizer.firstElementChild.textContent = `${t.w} of ${COLS} columns · ${t.h * ROW - GAP} px tall`;
    }
    const key = `${t.x},${t.y},${t.w},${t.h}`;
    if (key !== op.key) {
      op.key = key;
      const work = copy(op.base);
      const me = work.find((i) => i.id === t.id);
      Object.assign(me, t);
      compact(work, me, op.kind === 'size' ? { minW } : {});
      op.work = work;
      op.cur = me;
      place(work, { animate: true, skip: op.kind === 'move' ? op.el : null });
      area(ph, me);
      if (op.kind === 'size') sizer.style.top = `${me.y * ROW}px`;
    }
    if (op.kind === 'move') gsap.set(op.el, { x: left - op.el.offsetLeft, y: top - op.el.offsetTop });
  }
  // Near the top or bottom of the window the page scrolls, so a card can travel the whole page.
  function autoScroll() {
    if (!op) return;
    const top = 68 + 40;
    const v = op.py < top ? -Math.min(18, (top - op.py) / 3) : op.py > innerHeight - 50 ? Math.min(18, (op.py - innerHeight + 50) / 3) : 0;
    if (v) {
      const before = scrollY;
      window.scrollBy(0, v);
      if (scrollY !== before) update();
    }
    raf = requestAnimationFrame(autoScroll);
  }
  function upOp() {
    if (!op) return;
    const { el, kind, moved } = op;
    endOp();
    if (!moved) return;
    const visual = el.getBoundingClientRect();
    gsap.set(el, { x: 0, y: 0 });
    layout = compact(op.work);
    place(layout, { animate: true, skip: kind === 'move' ? el : null });
    if (kind === 'move' && !reduced()) {
      const b = el.getBoundingClientRect();
      gsap.fromTo(el, { x: visual.left - b.left, y: visual.top - b.top }, { x: 0, y: 0, duration: 0.34, ease: 'power3.out', clearProps: 'transform' });
    }
    say(describe(layout.find((i) => i.id === el.dataset.tile)));
    op = null;
    onEdit(true);
  }
  function endOp() {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', moveOp);
    window.removeEventListener('pointerup', upOp);
    window.removeEventListener('pointercancel', upOp);
    op.el.classList.remove('is-lifted', 'is-sizing');
    grid.classList.remove('is-busy');
    ph.hidden = true;
    sizer.hidden = true;
    if (!op.moved) {
      gsap.set(op.el, { clearProps: 'transform' });
      op = null;
    }
  }
  function dbl(e) {
    if (!editing) return;
    const handle = e.target.closest('.tile__rs');
    if (!handle) return;
    const id = handle.closest('.tile').dataset.tile;
    if (handle.dataset.dir === 'e') {
      // Width has no natural size; double-click the right edge to go full width and back.
      const work = copy(layout);
      const me = work.find((i) => i.id === id);
      const def = spec.get(id);
      me.w = me.w === COLS ? def.w : COLS;
      me.x = Math.min(me.x, COLS - me.w);
      layout = compact(compact(work, me, { minW }));
      place(layout, { animate: true });
      say(describe(me));
      onEdit(true);
    } else {
      fitHeight(id);
      onEdit(true);
    }
  }

  // ---- Keyboard: arrows move, Shift + arrows resize -----------------------------------
  function key(e) {
    if (!editing || op) return;
    const el = e.target.classList?.contains('tile') ? e.target : null;
    const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!el || !v) return;
    e.preventDefault();
    const work = copy(layout);
    const me = work.find((i) => i.id === el.dataset.tile);
    const d = spec.get(me.id);
    const sameCols = (o) => o !== me && o.x < me.x + me.w && o.x + o.w > me.x;
    if (e.shiftKey) {
      me.w = clamp(me.w + v[0], d.minW, COLS - me.x);
      me.h = clamp(me.h + v[1] * 2, d.minH, MAX_H);
      compact(work, me, { minW });
    } else if (v[0]) {
      // Left/right: nudge one column into free room, or swap places with the neighbour on that side.
      const nudged = { ...me, x: me.x + v[0] };
      const fits = nudged.x >= 0 && nudged.x + me.w <= COLS && !work.some((o) => o !== me && overlaps(nudged, o));
      if (fits) me.x = nudged.x;
      else {
        const sameRows = (o) => o !== me && o.y < me.y + me.h && o.y + o.h > me.y;
        const side = work
          .filter((o) => sameRows(o) && (v[0] < 0 ? o.x + o.w <= me.x : o.x >= me.x + me.w))
          .sort((a, b) => (v[0] < 0 ? b.x - a.x : a.x - b.x))[0];
        if (!side) return;
        if (v[0] < 0) {
          const x0 = side.x;
          side.x = me.x + me.w - side.w;
          me.x = x0;
        } else {
          const x0 = me.x;
          me.x = side.x + side.w - me.w;
          side.x = x0;
        }
        side.x = clamp(side.x, 0, COLS - side.w);
        me.x = clamp(me.x, 0, COLS - me.w);
      }
      compact(work, me);
    } else if (v[1] < 0) {
      // Up: take the place of the nearest card above; it drops below.
      const above = work.filter((o) => sameCols(o) && o.y + o.h <= me.y).sort((a, b) => b.y + b.h - (a.y + a.h))[0];
      if (!above) return;
      me.y = above.y;
      compact(work, me);
    } else {
      // Down: the nearest card below comes up into this place.
      const below = work.filter((o) => sameCols(o) && o.y >= me.y + me.h).sort((a, b) => a.y - b.y)[0];
      if (!below) return;
      below.y = me.y;
      compact(work, below);
    }
    layout = compact(work);
    place(layout, { animate: true });
    el.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    say(describe(me));
    onEdit(true);
  }

  grid.addEventListener('pointerdown', down);
  grid.addEventListener('dblclick', dbl);
  grid.addEventListener('keydown', key);
  const ro = new ResizeObserver(setMode);
  ro.observe(grid);
  setMode();
  place(layout);
  reorder();

  return {
    get editing() {
      return editing;
    },
    get mode() {
      return mode;
    },
    start,
    stop,
    reset,
    isDefault,
    destroy() {
      if (op) {
        endOp();
        op = null;
      }
      ro.disconnect();
      grid.removeEventListener('pointerdown', down);
      grid.removeEventListener('dblclick', dbl);
      grid.removeEventListener('keydown', key);
    },
  };
}
