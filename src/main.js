import { applyPrefs } from './core/prefs.js';
import { initClock, now } from './core/clock.js';
import { initStore, db } from './core/store.js';
import { sendBroadcast, resumeDelivery } from './core/ops.js';
import { renderShell } from './ui/shell.js';
import { startSim } from './core/sim.js';
import { startRouter } from './core/router.js';

applyPrefs();
initClock();
initStore();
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
