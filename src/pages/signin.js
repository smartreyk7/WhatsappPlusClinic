// Live mode: staff sign in before anything else loads (B4).
import { html, setHTML, $ } from '../core/dom.js';
import { logo } from '../core/icons.js';
import { BRAND } from '../config.js';
import { signIn } from '../core/api.js';

export function renderSignIn(root, error = '') {
  setHTML(
    root,
    html`<main class="signin">
      <form class="card signin__card" novalidate>
        <div class="signin__brand">${logo(40)}<span class="brand__name">${BRAND}</span></div>
        <h1 class="signin__title">Sign in</h1>
        <div class="field">
          <label class="field__label" for="si-email">Email</label>
          <input class="input" id="si-email" name="email" type="email" autocomplete="username" required />
        </div>
        <div class="field">
          <label class="field__label" for="si-password">Password</label>
          <input class="input" id="si-password" name="password" type="password" autocomplete="current-password" required />
        </div>
        <p class="field__error" role="alert" data-slot="error">${error}</p>
        <button type="submit" class="btn btn--primary">Sign in</button>
      </form>
    </main>`,
  );
  const form = $('form', root);
  const err = $('[data-slot="error"]', root);
  form.email.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    // An email copied from a link arrives as "mailto:…".
    const email = form.email.value.trim().replace(/^mailto:/i, '');
    if (!email || !form.password.value) {
      err.textContent = 'Enter your email and password.';
      return (email ? form.password : form.email).focus();
    }
    const btn = form.querySelector('button');
    btn.disabled = true;
    err.textContent = '';
    try {
      await signIn(email, form.password.value);
      location.reload(); // start the app with the session cookie
    } catch (x) {
      err.textContent = x.message;
      btn.disabled = false;
      form.password.select();
    }
  });
}
