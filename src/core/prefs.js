// Appearance preferences live apart from the demo data so a data reset keeps them.
const KEY = 'wpp:prefs';
const DEFAULTS = { theme: 'system', accent: 'harbor', density: 'comfortable' };
const dark = window.matchMedia('(prefers-color-scheme: dark)');

export function prefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (saved.accent === 'indigo') saved.accent = 'harbor'; // renamed in the 2026 redesign
    return { ...DEFAULTS, ...saved };
  } catch {
    return { ...DEFAULTS };
  }
}

export function applyPrefs(p = prefs()) {
  const root = document.documentElement;
  root.dataset.theme = p.theme === 'dark' || (p.theme === 'system' && dark.matches) ? 'dark' : 'light';
  root.dataset.accent = p.accent;
  root.dataset.density = p.density;
  window.dispatchEvent(new Event('wpp:prefs'));
}

export function setPrefs(patch) {
  const next = { ...prefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: still apply for this session */
  }
  applyPrefs(next);
  return next;
}

export const isDark = () => document.documentElement.dataset.theme === 'dark';
export const toggleTheme = () => setPrefs({ theme: isDark() ? 'light' : 'dark' });

dark.addEventListener?.('change', () => applyPrefs());
