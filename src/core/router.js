// Hash router: #/path/:param → page module with mount/update/refresh/unmount.
import { subscribe } from './store.js';
import { enter, countUp } from './anim.js';
import { markNav, setHeader } from '../ui/shell.js';
import { closeOverlays } from '../ui/overlay.js';
import today from '../pages/today.js';
import inbox from '../pages/inbox.js';
import patients from '../pages/patients.js';
import patientPage from '../pages/patient.js';
import schedule from '../pages/schedule.js';
import campaigns from '../pages/campaigns.js';
import broadcast from '../pages/broadcast.js';
import templateEditor from '../pages/template-editor.js';
import reports from '../pages/reports.js';
import settings from '../pages/settings.js';

const routes = [
  ['/today', today],
  ['/inbox', inbox],
  ['/inbox/:id', inbox],
  ['/patients', patients],
  ['/patients/:id', patientPage],
  ['/schedule', schedule],
  ['/schedule/:date', schedule],
  ['/schedule/:date/:view', schedule],
  ['/campaigns', campaigns],
  ['/campaigns/new', broadcast],
  ['/campaigns/:section', campaigns],
  ['/campaigns/templates/new', templateEditor],
  ['/campaigns/new/:preset', broadcast],
  ['/campaigns/:id/edit', broadcast],
  ['/campaigns/templates/:id/:mode', templateEditor],
  ['/reports', reports],
  ['/settings', settings],
  ['/settings/:section', settings],
];

function match(path) {
  const segs = path.split('/');
  for (const [pattern, page] of routes) {
    const parts = pattern.split('/');
    if (parts.length !== segs.length) continue;
    const params = {};
    const ok = parts.every((p, i) => {
      if (p.startsWith(':')) {
        params[p.slice(1)] = decodeURIComponent(segs[i]);
        return true;
      }
      return p === segs[i];
    });
    if (ok) return { page, params };
  }
  return null;
}

let current = null;
let frame = 0;

export function startRouter(outlet) {
  const go = () => {
    const path = location.hash.replace(/^#/, '') || '/today';
    const m = match(path);
    if (!m) {
      location.replace('#/today');
      return;
    }
    // A dialog or drawer belongs to the page it was opened on (Back, Forward, a link inside it).
    if (closeOverlays()) outlet.closest('[tabindex]')?.focus({ preventScroll: true });
    markNav(path);
    if (current && current.page === m.page && current.inst.update) {
      current.inst.update(m.params);
      return;
    }
    current?.inst.unmount?.();
    setHeader({ title: '' });
    outlet.innerHTML = '';
    outlet.className = `content${m.page.fill ? ' content--fill' : ''}`;
    window.scrollTo(0, 0);
    const inst = m.page.mount(outlet, m.params) || {};
    current = { page: m.page, inst };
    enter(outlet);
    countUp(outlet);
  };
  window.addEventListener('hashchange', go);
  subscribe(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => current?.inst.refresh?.());
  });
  go();
}
