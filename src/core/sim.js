// Demo life for the inbox. While the app runs on demo data, patients answer what the clinic
// sends and, every minute or two, someone new writes in. Every incoming message goes through
// receiveMessage, so the clinic's own rules (opt-out words, keyword replies, the away message,
// the greeting) decide what goes back. Settings > WhatsApp can switch it off.
import { db } from './store.js';
import { receiveMessage, onMessageRead } from './ops.js';
import { waitingOnUs } from './select.js';

// What patients write in about, with the label the front desk would give it.
const ARRIVALS = [
  ['booking', 'Hi, could I book a check-up for next week? Mornings are best for me.'],
  ['booking', 'Hello! Is there anything free on Friday afternoon?'],
  ['booking', 'Can I bring my daughter in for her vaccinations this week?'],
  ['question', 'Do you have parking at the clinic? It will be my first visit.'],
  ['question', 'What are your opening hours on Saturday?'],
  ['question', 'Do I need to fast before my blood test tomorrow?'],
  ['results', 'Hi, are my blood test results back yet?'],
  ['results', 'Has the doctor had a chance to look at my scan?'],
  ['reschedule', 'Sorry, something came up at work. Could I move my appointment to later in the week?'],
  ['reschedule', 'I am running about 15 minutes late, is that still okay?'],
  ['prescription', 'Could I get a repeat prescription for my inhaler please?'],
  ['prescription', 'The pharmacy says my prescription has not come through yet.'],
  ['billing', 'Do you accept Aetna? I am changing insurance next month.'],
];
// How patients answer a person: a question gets an answer, anything else a thank-you.
const ANSWERS = ['Yes, that works for me, thank you!', 'Could we make it a little later?', 'Perfect 👍', 'Let me check and get back to you.'];
const THANKS = ['Thank you! 🙏', 'Great, thanks.', 'Got it, see you then.', 'Thanks for letting me know.'];
// Templates whose outcome is already played out elsewhere (reminder confirmations).
const OWN_OUTCOME = new Set(['appointment_reminder', 'missed_appointment']);
const MAX_WAITING = 14; // stop adding arrivals once this many people are waiting on a reply

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const on = () => db().whatsapp.simulate !== false && db().whatsapp.connected;

let recent = []; // times of recent simulated replies, to keep bulk sends from flooding

function answer(convId, msgId) {
  if (!on()) return;
  const s = db();
  const c = s.conversations.find((x) => x.id === convId);
  const m = c?.messages.find((x) => x.id === msgId);
  const p = c && s.patients.find((x) => x.id === c.patientId);
  // Only messages a person sent, to someone who can still answer.
  if (!m || m.dir !== 'out' || m.auto || !m.authorId || !p || p.consent === 'opted_out') return;
  if (m.template && OWN_OUTCOME.has(m.template)) return;
  if (Math.random() > 0.6) return;
  const t = Date.now();
  recent = recent.filter((x) => t - x < 30_000);
  if (recent.length >= 3) return;
  recent.push(t);
  const text = m.buttons?.length ? pick(m.buttons) : /\?\s*$/.test(m.text.trim()) ? pick(ANSWERS) : pick(THANKS);
  setTimeout(() => on() && receiveMessage(p.id, text), 4000 + Math.random() * 9000);
}

function arrive() {
  if (!on()) return;
  const s = db();
  if (s.conversations.filter(waitingOnUs).length >= MAX_WAITING) return;
  const withChat = new Set(s.conversations.map((c) => c.patientId));
  const reachable = s.patients.filter((p) => p.consent === 'opted_in');
  // Mostly people the clinic already talks to, sometimes someone writing for the first time.
  const pool = Math.random() < 0.6 ? reachable.filter((p) => withChat.has(p.id)) : reachable.filter((p) => !withChat.has(p.id));
  const p = pick(pool.length ? pool : reachable);
  if (!p) return;
  const [label, text] = pick(ARRIVALS);
  receiveMessage(p.id, text, { label });
}

/** Start the simulation. Replies run in every tab; new arrivals only in the leading tab. */
export function startSim(isLeader) {
  onMessageRead(answer);
  const next = () =>
    setTimeout(
      () => {
        if (isLeader()) arrive();
        next();
      },
      70_000 + Math.random() * 80_000,
    );
  setTimeout(() => {
    if (isLeader()) arrive();
    next();
  }, 40_000 + Math.random() * 30_000);
}
