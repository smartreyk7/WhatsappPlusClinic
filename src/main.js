import { applyPrefs } from './core/prefs.js';
import { initClock, now } from './core/clock.js';
import { initStore, initLive, db } from './core/store.js';
import { sendBroadcast, resumeDelivery, applyRetention } from './core/ops.js';
import { startOfDay } from './core/format.js';
import { renderShell } from './ui/shell.js';
import { startSim } from './core/sim.js';
import { startRouter } from './core/router.js';
import { toast } from './ui/toast.js';
import { LIVE } from './config.js';
import { getSession, loadAll } from './core/api.js';
import { renderSignIn } from './pages/signin.js';

applyPrefs();
initClock();

// A failed save would otherwise lose work on reload without a word. Listen before the store's first save.
let hideStorageWarning = null;
window.addEventListener('wpp:save', (e) => {
  hideStorageWarning?.();
  hideStorageWarning = e.detail.ok
    ? null
    : toast("Changes aren't being saved: this browser's storage is full. Download a backup in Settings › Data, then reset the demo data.", {
        tone: 'warn',
        timeout: 0,
        link: { label: 'Open Settings › Data', href: '#/settings/data' },
      });
});
// A save the server refused: the store has already put back what the server holds.
window.addEventListener('wpp:sync', (e) => {
  if (e.detail.status === 401) return location.reload(); // signed out elsewhere, or the session ran out
  // No status: the server didn't answer, so the screen still holds changes that aren't saved.
  if (!e.detail.status) toast("Can't reach the clinic server. Your last changes aren't saved yet: keep this tab open, they go with your next change.", { tone: 'warn', timeout: 0 });
  else toast(`${e.detail.message} The screen shows what is saved.`, { tone: 'warn', timeout: 8000 });
});

if (LIVE) startLive();
else startDemo();

async function startLive() {
  const root = document.getElementById('app');
  try {
    if (!(await getSession())) return renderSignIn(root);
    initLive(await loadAll());
  } catch (e) {
    return renderSignIn(root, `Can't reach the clinic server: ${e.message}`);
  }
  startRouter(renderShell(root));
}

function startDemo() {
  initStore();
  applyRetention(); // Settings › Privacy › Keep conversations for; again each day in runScheduler
  startRouter(renderShell(document.getElementById('app')));

  // Scheduled broadcasts go out once their time arrives. Only one open tab runs the
  // scheduler (the one holding the lock), so a due broadcast is not sent from every tab.
  let leader = !navigator.locks;
  navigator.locks?.request('wpp:scheduler', () => {
    leader = true;
    return new Promise(() => {}); // hold until this tab closes; another tab then takes over
  });
  function runScheduler() {
    if (!leader) return;
    if ((db().privacy.lastCleanup?.at ?? 0) < startOfDay(now())) applyRetention();
    for (const b of db().broadcasts) {
      // sendBroadcast does nothing while WhatsApp is disconnected; the broadcast stays scheduled.
      if (b.status === 'scheduled' && b.scheduledAt <= now()) sendBroadcast(b.id);
      // A delivery cut short by a reload carries on where it stopped.
      else if (b.status === 'sending') resumeDelivery(b.id);
    }
  }
  setTimeout(runScheduler, 1500);
  setInterval(runScheduler, 30_000);

  // Demo patients: replies to what the clinic sends, and new messages now and then.
  startSim(() => leader);
}
