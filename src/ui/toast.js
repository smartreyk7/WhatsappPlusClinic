import { html } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { popIn, popOut } from '../core/anim.js';

/** Short confirmation at the bottom of the screen, optionally with Undo. */
export function toast(message, { undo = null, tone = 'ok', timeout = 4500 } = {}) {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast toast--${tone}`;
  el.setAttribute('role', 'status');
  el.innerHTML = String(
    html`<span class="toast__ico">${icon(tone === 'warn' ? 'alert' : 'check', 14)}</span><span class="toast__msg">${message}</span>${
      undo ? html`<button type="button" class="toast__btn">Undo</button>` : ''
    }`,
  );
  root.appendChild(el);
  while (root.children.length > 3) root.firstElementChild.remove();
  popIn(el, { y: 14 });

  let gone = false;
  let timer = setTimeout(dismiss, timeout);
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => {
    timer = setTimeout(dismiss, 2000);
  });
  el.querySelector('.toast__btn')?.addEventListener('click', () => {
    undo();
    dismiss();
  });
  function dismiss() {
    if (gone) return;
    gone = true;
    clearTimeout(timer);
    popOut(el, { y: 8 }).then(() => el.remove());
  }
}
