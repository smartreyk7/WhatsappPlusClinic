import { html } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { popIn, popOut } from '../core/anim.js';

/**
 * Short confirmation at the bottom of the screen, optionally with Undo or a link.
 * `timeout: 0` keeps it until the returned function is called.
 */
export function toast(message, { undo = null, link = null, tone = 'ok', timeout = 4500 } = {}) {
  const root = document.getElementById('toast-root');
  const lasting = timeout === 0;
  const el = document.createElement('div');
  el.className = `toast toast--${tone}${lasting ? ' is-lasting' : ''}`;
  el.setAttribute('role', lasting ? 'alert' : 'status');
  el.innerHTML = String(
    html`<span class="toast__ico">${icon(tone === 'warn' ? 'alert' : 'check', 14)}</span><span class="toast__msg">${message}</span>${
      undo ? html`<button type="button" class="toast__btn">Undo</button>` : ''
    }${link ? html`<a class="toast__btn" href="${link.href}">${link.label}</a>` : ''}`,
  );
  root.appendChild(el);
  // At most three passing toasts; a lasting one is never pushed out.
  [...root.querySelectorAll('.toast:not(.is-lasting)')].slice(0, -3).forEach((t) => t.remove());
  popIn(el, { y: 14 });

  let gone = false;
  let timer = 0;
  if (!lasting) {
    timer = setTimeout(dismiss, timeout);
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', () => {
      timer = setTimeout(dismiss, 2000);
    });
  }
  el.querySelector('button.toast__btn')?.addEventListener('click', () => {
    undo();
    dismiss();
  });
  function dismiss() {
    if (gone) return;
    gone = true;
    clearTimeout(timer);
    popOut(el, { y: 8 }).then(() => el.remove());
  }
  return dismiss;
}
