// Live mode: the lock on the Edit patient form (B3b). While the form is open its holder's
// browser sends a heartbeat every 30 s; another person sees who is editing and may take over
// after 5 idle minutes.
import { html } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { now } from '../core/clock.js';
import { time, rel } from '../core/format.js';
import { lockPatient, beatPatient, unlockPatient } from '../core/api.js';
import { settled } from '../core/store.js';

const BEAT_MS = 30_000;

/**
 * Keep the lock while modal m is open. onLost(info) runs once if the lock is taken over
 * ({ takenBy, at }) or the session ends ({ signedOut: true }). Returns { release, check }:
 * release() lets go once pending saves are sent; check() asks the server now and resolves
 * true while the lock is still ours (call it before saving).
 */
export function holdPatientLock(m, pid, { onLost }) {
  let active = false;
  let stopped = false;
  const mark = () => (active = true);
  m.el.addEventListener('input', mark);
  m.el.addEventListener('click', mark);
  const lose = (info) => {
    stop();
    onLost(info);
  };
  const beat = async (typedNow = false) => {
    const typed = active || typedNow;
    active = false;
    try {
      await beatPatient(pid, typed);
    } catch (e) {
      if (e.status === 401) return lose({ signedOut: true });
      if (e.status === 409 && e.body?.takenBy) return lose(e.body);
      // Let go from this person's other tab: take it again. No status: the server is down; the next beat retries.
      if (e.status === 409) await lockPatient(pid).catch((x) => x.status === 409 && lose({ takenBy: x.body.by, at: x.body.since }));
    }
  };
  const timer = setInterval(beat, BEAT_MS);
  const onHide = () => unlockPatient(pid).catch(() => {});
  window.addEventListener('pagehide', onHide);
  function stop() {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener('pagehide', onHide);
  }
  return {
    release: () => {
      if (stopped) return;
      stop();
      // The save goes first: letting go before it would let someone open stale values, and refuse the save.
      settled().finally(() => unlockPatient(pid).catch(() => {}));
    },
    check: async () => {
      if (!stopped) await beat(true);
      return !stopped;
    },
  };
}

/** The banner for a patient someone else is editing, or for a lock that was lost. */
export function lockBanner(info) {
  if (info.signedOut) return html`<div class="banner banner--amber edit-lock" role="alert">${icon('alert', 16)} You were signed out. Your changes here were not saved.</div>`;
  if (info.takenBy)
    return html`<div class="banner banner--amber edit-lock" role="alert">${icon('alert', 16)} <span>${info.takenBy.name} took over editing at ${time(info.at)}. Your changes here were not saved. They stay on screen so you can pass them on.</span></div>`;
  return html`<div class="banner banner--sky edit-lock" role="status">${icon('lock', 16)} <span><b>${info.by.name} is editing this patient</b><br />since ${time(info.since)} · last active ${rel(now() - info.idleSecs * 1000, now())}${info.canTakeOver ? '' : '. You can take over after 5 minutes of no activity.'}</span></div>`;
}
