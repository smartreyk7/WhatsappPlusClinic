// Tiny templating + event delegation helpers (no framework).

class Raw {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}

/** Mark a string as trusted HTML so `html` does not escape it. */
export const raw = (s) => new Raw(String(s));

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const part = (v) => {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  return esc(v);
};

/** Tagged template that escapes every interpolated value unless it is `raw`/`html`. */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += part(values[i]) + strings[i + 1];
  return new Raw(out);
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function setHTML(el, content) {
  if (el) el.innerHTML = part(content);
  return el;
}

/** True when the user has changed a field from what the last render drew in it. */
function edited(el) {
  if (el.type === 'checkbox' || el.type === 'radio') return el.checked !== el.defaultChecked;
  if (el.tagName === 'SELECT') {
    const d = [...el.options].find((o) => o.defaultSelected) || el.options[0];
    return el.value !== (d ? d.value : '');
  }
  return 'defaultValue' in el ? el.value !== el.defaultValue : true;
}

/**
 * Re-render while keeping what the user typed and where the caret was. Only fields the user
 * changed keep their value; the rest show the new render, so a value the app changed itself
 * (undo, a new token, a restore) appears. Pages that hold every field in their own state pass
 * { values: false } to keep only focus and caret.
 */
export function keepInputs(root, render, { values = true } = {}) {
  const sel = 'input[name], textarea[name], select[name], [data-persist]';
  const key = (el) =>
    [el.form?.id || '', el.name || el.dataset.persist, el.type === 'radio' || el.type === 'checkbox' ? el.value : ''].join('|');
  const saved = new Map(
    $$(sel, root).map((el) => [
      key(el),
      { edited: edited(el), value: el.value, checked: el.checked, focus: document.activeElement === el, start: el.selectionStart, end: el.selectionEnd },
    ]),
  );
  render();
  let focus = null;
  for (const el of $$(sel, root)) {
    const s = saved.get(key(el));
    if (!s) continue;
    if (values && s.edited) {
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = s.checked;
      else if (el.type !== 'file') el.value = s.value;
    }
    if (s.focus) focus = [el, s];
  }
  if (focus) {
    const [el, s] = focus;
    el.focus();
    try {
      if (s.start != null) el.setSelectionRange(s.start, s.end);
    } catch {
      /* not a text field */
    }
  }
}

// ---- Delegated events -------------------------------------------------------
// Elements declare handlers by name: data-action (click), data-input, data-change,
// data-submit (forms) and data-keydown. Modules register names with `on()`.
const ATTR = { click: 'action', input: 'input', change: 'change', submit: 'submit', keydown: 'keydown' };
const registry = Object.fromEntries(Object.keys(ATTR).map((t) => [t, new Map()]));

// Each name keeps a stack of handlers: the newest wins, and when it is removed the
// previous one (e.g. from a modal still open underneath) becomes active again.
export function on(map, type = 'click') {
  const reg = registry[type];
  for (const [name, fn] of Object.entries(map)) {
    const stack = reg.get(name);
    if (stack) stack.push(fn);
    else reg.set(name, [fn]);
  }
  return () => {
    for (const [name, fn] of Object.entries(map)) {
      const stack = reg.get(name);
      if (!stack) continue;
      const i = stack.lastIndexOf(fn);
      if (i >= 0) stack.splice(i, 1);
      if (!stack.length) reg.delete(name);
    }
  };
}

/** Register several event types at once: { click: {...}, change: {...} } */
export function onAll(handlers = {}) {
  const offs = Object.entries(handlers).map(([type, map]) => on(map, type));
  return () => offs.forEach((off) => off());
}

for (const [type, attr] of Object.entries(ATTR)) {
  document.addEventListener(
    type,
    (e) => {
      const el = e.target instanceof Element ? e.target.closest(`[data-${attr}]`) : null;
      if (!el) return;
      // Never let a form with a data-submit name fall through to a native GET submit.
      if (type === 'submit') e.preventDefault();
      const stack = registry[type].get(el.dataset[attr]);
      const fn = stack?.[stack.length - 1];
      if (!fn) return;
      if (type === 'click' && el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
      fn(el, e);
    },
    type === 'submit',
  );
}
