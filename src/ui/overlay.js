// Modals, drawers, popovers and confirm dialogs.
import { html, setHTML, onAll } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { popIn, popOut, fade } from '../core/anim.js';

const stack = [];
let popovers = [];
const layer = () => document.getElementById('overlay-root');
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !stack.length) return;
  e.preventDefault();
  stack[stack.length - 1].close();
});

function trapFocus(panel, e) {
  if (e.key !== 'Tab') return;
  const items = [...panel.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * Open a modal (kind 'modal'), a right-hand drawer ('drawer') or the search palette ('palette').
 * `handlers` are delegated event maps ({ click, input, change, submit }) active while it is open.
 */
export function openModal({ title = '', sub = '', body = '', foot = '', size = 'md', kind = 'modal', handlers = {}, label = '', onOpen, onClose } = {}) {
  closePopovers();
  const wrap = document.createElement('div');
  wrap.className = `overlay${kind === 'drawer' ? ' overlay--drawer' : kind === 'palette' ? ' overlay--palette' : ''}`;
  const panelClass = kind === 'drawer' ? 'drawer' : `modal modal--${size}${kind === 'palette' ? ' palette' : ''}`;
  wrap.innerHTML = String(html`<div class="overlay__backdrop" data-close></div>
    <div class="${panelClass}" role="dialog" aria-modal="true" aria-label="${label || title}">
      ${title
        ? html`<header class="modal__head">
            <div class="grow"><h2 class="modal__title">${title}</h2>${sub ? html`<p class="modal__sub">${sub}</p>` : ''}</div>
            <button type="button" class="btn btn--ghost btn--icon btn--sm" data-close aria-label="Close">${icon('x', 18)}</button>
          </header>`
        : ''}
      <div class="${kind === 'palette' ? 'palette__body' : 'modal__body'}">${body}</div>
      ${foot || kind === 'drawer' ? html`<footer class="modal__foot">${foot}</footer>` : ''}
    </div>`);
  layer().appendChild(wrap);
  const panel = wrap.querySelector('[role="dialog"]');
  const backdrop = wrap.querySelector('.overlay__backdrop');
  const off = onAll(handlers);
  const prevFocus = document.activeElement;
  let closed = false;

  const api = {
    el: panel,
    close,
    setBody: (content) => setHTML(panel.querySelector('.modal__body'), content),
    setFoot: (content) => setHTML(panel.querySelector('.modal__foot'), content),
  };
  // `restoreFocus: false` when the page is changing: focus then goes to the new page, not back
  // to the button that opened this.
  function close({ restoreFocus = true } = {}) {
    if (closed) return;
    closed = true;
    off();
    stack.splice(stack.indexOf(api), 1);
    onClose?.();
    Promise.all([popOut(panel, kind === 'drawer' ? { x: 32 } : { y: 8, scale: 0.98 }), fade(backdrop, 0)]).then(() => {
      wrap.remove();
      if (restoreFocus && prevFocus && document.contains(prevFocus)) prevFocus.focus?.();
    });
  }

  wrap.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
  });
  panel.addEventListener('keydown', (e) => trapFocus(panel, e));
  stack.push(api);
  fade(backdrop, 1);
  popIn(panel, kind === 'drawer' ? { x: 40 } : { y: 12, scale: 0.98 });
  setTimeout(() => {
    if (closed) return;
    const target =
      panel.querySelector('[autofocus]') ||
      panel.querySelector('.modal__body input:not([type="hidden"]):not([readonly]):not([type="checkbox"]), .modal__body select, .modal__body textarea') ||
      panel.querySelector('.modal__foot .btn--primary, .modal__foot button');
    target?.focus();
  }, 40);
  onOpen?.(panel, api);
  return api;
}

export const openDrawer = (opts) => openModal({ ...opts, kind: 'drawer' });

export function closePopovers() {
  [...popovers].forEach((p) => p.close());
}

/**
 * Close every popover, modal, drawer and the search palette, top one first, as Cancel would:
 * `onClose` runs and an open confirmDialog resolves as cancelled. The router calls this when the
 * page changes. Returns true when focus was inside one of them, so the caller can move it.
 */
export function closeOverlays() {
  closePopovers();
  const open = stack.slice();
  const hadFocus = open.some((o) => o.el.contains(document.activeElement));
  open.reverse().forEach((o) => o.close({ restoreFocus: false }));
  return hadFocus;
}

/** Anchored popover. Clicking an action inside closes it unless the action sits in [data-keep]. */
export function openPopover(anchor, content, { handlers = {}, align = 'start', width = null, onClose } = {}) {
  const already = popovers.find((p) => p.anchor === anchor);
  closePopovers();
  if (already) return null; // second click on the same button toggles it closed

  const el = document.createElement('div');
  el.className = 'popover';
  if (width) el.style.width = `${width}px`;
  el.innerHTML = String(content);
  layer().appendChild(el);
  place(el, anchor, align);

  const off = onAll(handlers);
  let closed = false;
  const api = { el, anchor, close };
  const outside = (e) => {
    if (!el.contains(e.target) && !anchor.contains(e.target)) close();
  };
  function close() {
    if (closed) return;
    closed = true;
    off();
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('resize', close);
    popovers = popovers.filter((p) => p !== api);
    const i = stack.indexOf(api);
    if (i >= 0) stack.splice(i, 1);
    onClose?.();
    popOut(el, { y: -4 }).then(() => el.remove());
  }
  setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
  window.addEventListener('resize', close);
  el.addEventListener('click', (e) => {
    const t = e.target.closest('[data-action], a[href]');
    if (t && !t.closest('[data-keep]')) setTimeout(close, 0);
  });
  popovers.push(api);
  stack.push(api);
  popIn(el, { y: -6, scale: 0.98 });
  return api;
}

function place(el, anchor, align) {
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  let left = align === 'end' ? r.right - w : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
  let top = r.bottom + 6;
  if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

export function confirmDialog({ title, text = '', confirm = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let ok = false;
    const m = openModal({
      title,
      size: 'sm',
      body: html`<p class="muted">${text}</p>`,
      foot: html`<button type="button" class="btn" data-close>Keep it</button>
        <button type="button" class="btn ${danger ? 'btn--danger-solid' : 'btn--primary'}" data-action="confirm-ok" autofocus>${confirm}</button>`,
      handlers: {
        click: {
          'confirm-ok': () => {
            ok = true;
            m.close();
          },
        },
      },
      onClose: () => resolve(ok),
    });
  });
}
