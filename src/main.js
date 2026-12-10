import { applyPrefs } from './core/prefs.js';
import { initClock, now } from './core/clock.js';
import { initStore, db } from './core/store.js';
import { sendBroadcast } from './core/ops.js';
import { renderShell } from './ui/shell.js';
import { startRouter } from './core/router.js';

applyPrefs();
initClock();
initStore();
startRouter(renderShell(document.getElementById('app')));

// Scheduled broadcasts go out once their time arrives.
setInterval(() => {
  for (const b of db().broadcasts) if (b.status === 'scheduled' && b.scheduledAt <= now()) sendBroadcast(b.id);
}, 30_000);
