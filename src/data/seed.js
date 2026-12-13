// Deterministic demo data, generated relative to today so the app always feels live.
import { startOfDay, addDays, atTime, slug, longDay, time, weekday, weekdayLong, parseHHMM, MIN, DAY } from '../core/format.js';
import { DEMO_DAY_START } from '../config.js';
import { TYPE_MINS, REASONS } from './defs.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FEMALE = ['Abigail', 'Adaeze', 'Ayesha', 'Beatrice', 'Camila', 'Chiara', 'Daniela', 'Eleanor', 'Fatima', 'Freya', 'Gabriela', 'Harper', 'Ifeoma', 'Isla', 'Jasmine', 'Kavya', 'Lara', 'Leila', 'Lucy', 'Maeve', 'Mariam', 'Naomi', 'Nora', 'Paula', 'Priyanka', 'Rosa', 'Ruby', 'Selin', 'Tara', 'Valentina', 'Wen', 'Yara', 'Zainab', 'Anika', 'Bianca', 'Celeste', 'Elif', 'Greta', 'Mabel', 'Phoebe'];
const MALE = ['Aarav', 'Adrian', 'Ahmed', 'Alejandro', 'Ben', 'Callum', 'Darius', 'Eitan', 'Emeka', 'Felipe', 'Finn', 'Hamza', 'Hugo', 'Idris', 'Jonah', 'Kenji', 'Kofi', 'Luca', 'Mateo', 'Mohammed', 'Nikhil', 'Oscar', 'Owen', 'Pablo', 'Rohan', 'Ruben', 'Samir', 'Theo', 'Tobias', 'Umar', 'Victor', 'Wei', 'Xavier', 'Yannick', 'Zane', 'Arjun', 'Bilal', 'Cormac', 'Dmitri', 'Ezra'];
const LAST = ['Andersen', 'Baptiste', 'Brennan', 'Castillo', 'Chen', 'Coleman', 'Dasgupta', 'Delgado', 'Dube', 'Eriksen', 'Farouk', 'Fernando', 'Fischer', 'Garcia', 'Gupta', 'Haddad', 'Halloran', 'Ibrahim', 'Ito', 'Jansen', 'Kapoor', 'Kim', 'Kowalski', 'Laurent', 'Lindqvist', 'Mahmoud', 'Marsh', 'Moreau', 'Mwangi', 'Nakamura', 'Nguyen', 'Novak', 'Obi', "O'Neill", 'Ortega', 'Patel', 'Petrov', 'Quinn', 'Ramos', 'Romano', 'Sato', 'Schmidt', 'Sharma', 'Sullivan', 'Takahashi', 'Torres', 'Usman', 'Varga', 'Wallace', 'Whitaker', 'Yilmaz', 'Zhou'];
const CITIES = ['Riverbend', 'Millbrook', 'Cedar Falls', 'Harbor View', 'Oakdale', 'Westfield'];
const AREAS = ['206', '312', '415', '503', '512', '617', '646', '720'];
const ALLERGIES = ['Penicillin', 'Peanuts', 'Latex', 'Shellfish', 'Sulfa drugs', 'Ibuprofen', 'Pollen', 'Eggs'];
const CONDITIONS = ['Hypertension', 'Type 2 diabetes', 'Asthma', 'Hypothyroidism', 'COPD', 'High cholesterol', 'Atrial fibrillation', 'Eczema'];
const NOTES = [
  'Prefers morning appointments.',
  'Needs a Spanish interpreter for consultations.',
  'Hard of hearing: please face the patient and speak clearly.',
  'Ask about insurance renewal at the next visit.',
  'Mother is the main contact for appointments.',
  'Anxious about needles, allow a few extra minutes.',
  'Uses a wheelchair, book the ground-floor room.',
];

/** Opening hours by weekday, index 0 = Sunday. */
/** Sent automatically after a no-show when Settings > Reminders asks for it. */
export const MISSED_TEMPLATE = {
  name: 'missed_appointment',
  category: 'utility',
  language: 'English',
  status: 'approved',
  body: 'Hi {{1}}, we missed you at your appointment with {{2}} on {{3}}. Tap Rebook and we will find you a new time.',
  params: ['first_name', 'clinician', 'date'],
  buttons: ['Rebook'],
};
export const REMINDER_DEFAULTS = {
  enabled: true,
  first: 24,
  sendAt: '11:00',
  templateId: 't1',
  askConfirm: true,
  nudge: { enabled: true, hours: 2 },
  missed: { enabled: true },
};

/** Fill in settings added after this browser first saved its data. */
export function upgrade(s) {
  const r = (s.reminders ||= {});
  if (r.first == null) r.first = Array.isArray(r.offsets) && r.offsets.length ? Math.max(...r.offsets) : REMINDER_DEFAULTS.first;
  delete r.offsets;
  for (const k of ['enabled', 'sendAt', 'templateId', 'askConfirm']) if (r[k] == null) r[k] = REMINDER_DEFAULTS[k];
  r.nudge ||= structuredClone(REMINDER_DEFAULTS.nudge);
  if (s.whatsapp && s.whatsapp.simulate == null) s.whatsapp.simulate = true;
  if (s.privacy && s.privacy.lastCleanup === undefined) s.privacy.lastCleanup = null;
  if (!r.missed) {
    // First upgrade only: the missed-visit message arrives with its template. Deleting the
    // template later is the clinic's choice, so it is not put back on the next load.
    r.missed = structuredClone(REMINDER_DEFAULTS.missed);
    if (!s.templates.some((t) => t.name === MISSED_TEMPLATE.name)) {
      const id = s.templates.some((t) => t.id === 't9') ? `t9${Date.now().toString(36)}` : 't9';
      s.templates.push({ id, ...MISSED_TEMPLATE, updatedAt: Date.now() });
    }
  }
  return s;
}

export const HOURS = [
  { closed: true, open: '09:00', close: '13:00' },
  { closed: false, open: '08:30', close: '17:00' },
  { closed: false, open: '08:30', close: '17:00' },
  { closed: false, open: '08:30', close: '17:00' },
  { closed: false, open: '08:30', close: '17:00' },
  { closed: false, open: '08:30', close: '17:00' },
  { closed: false, open: '09:00', close: '13:00' },
];

const TYPE_BY = {
  c1: [['Consultation', 40], ['Follow-up', 25], ['Annual check-up', 15], ['Blood test', 10], ['Vaccination', 10]],
  c2: [['Well-child check', 35], ['Consultation', 35], ['Vaccination', 30]],
  c3: [['Skin check', 40], ['Consultation', 30], ['Procedure', 15], ['Follow-up', 15]],
  c4: [['Consultation', 40], ['ECG', 25], ['Follow-up', 35]],
  c5: [['Blood test', 35], ['Vaccination', 35], ['Dressing', 15], ['BP check', 15]],
};

export function seed() {
  const R = mulberry32(240913);
  const pick = (a) => a[Math.floor(R() * a.length)];
  const chance = (p) => R() < p;
  const between = (a, b) => a + Math.floor(R() * (b - a + 1));
  const weighted = (pairs) => {
    let total = 0;
    for (const [, w] of pairs) total += w;
    let r = R() * total;
    for (const [v, w] of pairs) {
      r -= w;
      if (r < 0) return v;
    }
    return pairs[pairs.length - 1][0];
  };
  const uniq = (a) => [...new Set(a)];

  const today = startOfDay(Date.now());
  const NOW = atTime(today, DEMO_DAY_START.h, DEMO_DAY_START.m);
  const ago = (mins) => NOW - mins * MIN;
  const minsAgo = (t) => Math.round((NOW - t) / MIN);
  const yearsOld = (p) => (today - p.dob) / (365.25 * DAY);

  const clinic = {
    name: 'Riverbend Family Practice',
    phone: '+1 (503) 555-0142',
    email: 'hello@riverbend.example',
    address: '214 Mill Street, Riverbend, OR 97000',
    timezone: 'America/Los_Angeles',
    slotMins: 15,
    hours: HOURS.map((h) => ({ ...h })),
  };
  const isClosed = (day) => clinic.hours[new Date(day).getDay()].closed;
  const nextOpen = (day) => {
    let d = addDays(startOfDay(day), 1);
    while (isClosed(d)) d = addDays(d, 1);
    return d;
  };
  const openBefore = (day, n) => {
    let d = addDays(startOfDay(day), -n);
    while (isClosed(d)) d = addDays(d, -1);
    return d;
  };
  const workday = isClosed(today) ? nextOpen(today) : today;
  const isSat = new Date(workday).getDay() === 6;

  const clinicians = [
    { id: 'c1', name: 'Dr. Priya Nair', short: 'Dr. Nair', role: 'General practice', room: 'Room 1', color: 1, days: [1, 2, 3, 4, 5, 6] },
    { id: 'c2', name: 'Dr. Samuel Ortiz', short: 'Dr. Ortiz', role: 'Pediatrics', room: 'Room 2', color: 2, days: [1, 2, 3, 4, 5, 6] },
    { id: 'c3', name: 'Dr. Hana Kobayashi', short: 'Dr. Kobayashi', role: 'Dermatology', room: 'Room 3', color: 3, days: [1, 2, 3, 4, 5] },
    { id: 'c4', name: 'Dr. Elias Brandt', short: 'Dr. Brandt', role: 'Cardiology', room: 'Room 4', color: 4, days: [1, 2, 3, 4, 5] },
    { id: 'c5', name: 'Clara Holm', short: 'Nurse Holm', role: 'Practice nurse', room: 'Treatment room', color: 5, days: [1, 2, 3, 4, 5, 6] },
  ];
  const clinName = (id) => clinicians.find((c) => c.id === id).name;

  const team = [
    { id: 'u1', name: 'Maya Fernandes', role: 'Front desk lead', access: 'Admin', email: 'maya@riverbend.example', status: 'active' },
    { id: 'u2', name: 'Tom Becker', role: 'Front desk', access: 'Member', email: 'tom@riverbend.example', status: 'active' },
    { id: 'u3', name: 'Ines Duarte', role: 'Practice manager', access: 'Admin', email: 'ines@riverbend.example', status: 'active' },
    ...clinicians.map((c) => ({
      id: `t${c.id}`,
      name: c.name,
      role: c.role,
      access: 'Clinician',
      email: `${slug(c.name.replace(/^Dr\.\s*/, '')).split('-')[0]}@riverbend.example`,
      status: 'active',
      clinicianId: c.id,
    })),
  ];

  // ---- Patients --------------------------------------------------------------
  const patients = [];
  const ids = new Set();
  const phones = new Set();
  for (let i = 0; i < 480; i++) {
    const sex = chance(0.52) ? 'F' : 'M';
    const first = pick(sex === 'F' ? FEMALE : MALE);
    const last = pick(LAST);
    const ageY = weighted([
      [between(0, 4), 7],
      [between(5, 15), 11],
      [between(16, 34), 24],
      [between(35, 64), 36],
      [between(65, 92), 22],
    ]);
    const dob = addDays(today, -(ageY * 365 + between(0, 364)));
    let id = slug(`${first}-${last}`);
    if (ids.has(id)) {
      let n = 2;
      while (ids.has(`${id}-${n}`)) n++;
      id = `${id}-${n}`;
    }
    ids.add(id);
    let phone;
    do phone = `+1 (${pick(AREAS)}) 555-01${String(between(0, 99)).padStart(2, '0')}`;
    while (phones.has(phone));
    phones.add(phone);

    const kid = ageY < 16;
    const chronic = !kid && chance(ageY > 50 ? 0.38 : 0.14);
    const tags = [];
    if (kid) tags.push('kids');
    if (ageY >= 65) tags.push('senior');
    if (chronic) tags.push('chronic');
    if (sex === 'F' && ageY >= 20 && ageY <= 40 && chance(0.07)) tags.push('prenatal');
    const isNew = chance(0.05);
    if (isNew) tags.push('new');
    if (chance(0.08)) tags.push('followup');
    if (chance(0.04)) tags.push('insurance');
    const consent = weighted([
      ['opted_in', 82],
      ['pending', 11],
      ['opted_out', 7],
    ]);
    const createdAt = isNew ? addDays(today, -between(1, 29)) : addDays(today, -between(40, 2200));
    patients.push({
      id,
      first,
      last,
      sex,
      dob,
      phone,
      email: `${slug(first)}.${slug(last)}${chance(0.3) ? between(1, 99) : ''}@${pick(['mailbox.example', 'inbox.example', 'post.example'])}`.replace(/-/g, ''),
      language: weighted([
        ['English', 70],
        ['Spanish', 12],
        ['Portuguese', 4],
        ['Hindi', 4],
        ['Arabic', 3],
        ['French', 3],
        ['Mandarin', 4],
      ]),
      city: pick(CITIES),
      clinicianId: kid
        ? chance(0.85)
          ? 'c2'
          : 'c5'
        : weighted([
            ['c1', 50],
            ['c3', 15],
            ['c4', ageY > 50 ? 25 : 8],
            ['c5', 10],
          ]),
      tags,
      consent,
      consentAt: consent === 'opted_in' ? Math.max(createdAt, addDays(today, -between(5, 700))) : null,
      allergies: chance(0.2) ? uniq([pick(ALLERGIES), ...(chance(0.3) ? [pick(ALLERGIES)] : [])]) : [],
      conditions: chronic ? uniq([pick(CONDITIONS), ...(chance(0.35) ? [pick(CONDITIONS)] : [])]) : kid && chance(0.08) ? ['Asthma'] : [],
      lastCheckup: isNew ? null : addDays(today, -between(20, 620)),
      createdAt,
      notes: [],
    });
  }

  // ---- Appointments ----------------------------------------------------------
  const kids = patients.filter((p) => p.tags.includes('kids'));
  const adults = patients.filter((p) => !p.tags.includes('kids'));
  const panels = Object.fromEntries(clinicians.map((c) => [c.id, patients.filter((p) => p.clinicianId === c.id)]));
  const patientFor = (cid) => {
    if (cid === 'c2') return pick(kids);
    const own = panels[cid];
    if (own.length && chance(cid === 'c5' ? 0.4 : 0.65)) return pick(own);
    return pick(cid === 'c5' ? patients : adults);
  };

  let seq = 0;
  const nextId = () => `a${(++seq).toString(36)}`;
  let appointments = [];

  function makeAppt(c, t, type, mins, d) {
    let p = patientFor(c.id);
    for (let i = 0; i < 4 && p.createdAt > t; i++) p = patientFor(c.id);
    const a = {
      id: nextId(),
      patientId: p.id,
      clinicianId: c.id,
      start: t,
      dur: mins,
      type,
      reason: pick(REASONS[type]),
      source: weighted([
        ['whatsapp', 46],
        ['phone', 30],
        ['online', 14],
        ['walk_in', 10],
      ]),
      status: 'booked',
      reminder: null,
    };
    const end = t + mins * MIN;
    if (d > 0) {
      a.status = chance(0.03) ? 'cancelled' : chance(0.15) ? 'confirmed' : 'booked';
      return a;
    }
    if (p.consent === 'opted_in' && a.source !== 'walk_in' && chance(0.96)) {
      a.reminder = {
        sentAt: atTime(addDays(startOfDay(t), -1), 11, between(0, 20)),
        state: weighted([
          ['confirmed', 68],
          ['read', 16],
          ['delivered', 9],
          ['reschedule', 4],
          ['failed', 3],
        ]),
      };
    }
    const rs = a.reminder?.state;
    if (d < 0 || end <= NOW) {
      const noShow = !a.reminder || rs === 'failed' ? 0.11 : rs === 'confirmed' ? 0.015 : 0.05;
      a.status = chance(rs === 'reschedule' ? 0.6 : 0.03) ? 'cancelled' : chance(noShow) ? 'no_show' : 'done';
      if (a.status === 'done') a.delay = between(0, 14);
    } else if (t <= NOW) {
      a.status = 'in_consult';
      a.arrivedAt = t - between(4, 14) * MIN;
      a.calledAt = Math.min(NOW - 2 * MIN, t + between(0, 6) * MIN);
    } else if (t <= NOW + 40 * MIN && chance(0.7)) {
      a.status = 'arrived';
      a.arrivedAt = NOW - between(1, 16) * MIN;
    } else {
      a.status = chance(0.03) ? 'cancelled' : rs === 'confirmed' ? 'confirmed' : 'booked';
    }
    return a;
  }

  for (let d = -84; d <= 21; d++) {
    const day = addDays(today, d);
    const dow = new Date(day).getDay();
    const hours = clinic.hours[dow];
    if (hours.closed) continue;
    const o = parseHHMM(hours.open);
    const cl = parseHHMM(hours.close);
    const open = atTime(day, o.h, o.m);
    const close = atTime(day, cl.h, cl.m);
    const lunchS = atTime(day, 12, 30);
    const lunchE = atTime(day, 13, 30);
    const hasLunch = close > lunchE;
    for (const c of clinicians) {
      if (!c.days.includes(dow)) continue;
      const fill = d < 0 ? 0.74 : d === 0 ? 0.8 : d <= 7 ? 0.62 - d * 0.03 : 0.24;
      let t = open;
      while (t < close) {
        if (hasLunch && t >= lunchS && t < lunchE) {
          t = lunchE;
          continue;
        }
        const type = weighted(TYPE_BY[c.id]);
        const mins = TYPE_MINS[type];
        const end = t + mins * MIN;
        if (end > close) break;
        if (hasLunch && t < lunchS && end > lunchS) {
          t = lunchE;
          continue;
        }
        if (chance(fill)) appointments.push(makeAppt(c, t, type, mins, d));
        t = end;
      }
    }
  }

  const byId = new Map(patients.map((p) => [p.id, p]));
  for (const a of appointments) {
    if (a.status !== 'done' || (a.type !== 'Annual check-up' && a.type !== 'Well-child check')) continue;
    const p = byId.get(a.patientId);
    if (!p.lastCheckup || a.start > p.lastCheckup) p.lastCheckup = a.start;
  }
  for (let i = 0; i < 40; i++) {
    pick(patients).notes.push({ id: `pn${i}`, at: ago(between(60 * 24, 60 * 24 * 300)), authorId: pick(['u1', 'u2', 'u3']), text: pick(NOTES) });
  }

  // ---- Templates, settings ---------------------------------------------------
  const templates = [
    { id: 't1', name: 'appointment_reminder', category: 'utility', language: 'English', status: 'approved', body: 'Hi {{1}}, this is a reminder of your appointment with {{2}} on {{3}} at {{4}}. Please confirm, or let us know if you need to reschedule.', params: ['first_name', 'clinician', 'date', 'time'], buttons: ['Confirm', 'Reschedule'], updatedAt: addDays(today, -58) },
    { id: 't2', name: 'appointment_booked', category: 'utility', language: 'English', status: 'approved', body: "Hi {{1}}, you're booked in with {{2}} on {{3}} at {{4}}. Reply here if you need to change anything.", params: ['first_name', 'clinician', 'date', 'time'], buttons: [], updatedAt: addDays(today, -58) },
    { id: 't3', name: 'annual_review_due', category: 'utility', language: 'English', status: 'approved', header: 'Time for your yearly review', body: 'Hi {{1}}, our records show you are due for your yearly review at {{2}}. Tap below and we will find a time that suits you.', params: ['first_name', 'clinic'], buttons: ['Book a time'], updatedAt: addDays(today, -41) },
    { id: 't4', name: 'flu_vaccine_clinic', category: 'marketing', language: 'English', status: 'approved', body: 'Flu season is here, {{1}}. Walk-in flu vaccines run every weekday 2–5 pm at {{2}}. Reply BOOK and we will save you a time.', params: ['first_name', 'clinic'], footer: 'Reply STOP to opt out', buttons: ['Book', 'Not now'], updatedAt: addDays(today, -30) },
    { id: 't5', name: 'results_available', category: 'utility', language: 'English', status: 'approved', body: 'Hi {{1}}, your recent results are ready. Reply here or call us to arrange a quick follow-up with {{2}}.', params: ['first_name', 'clinician'], buttons: [], updatedAt: addDays(today, -73) },
    { id: 't6', name: 'holiday_closure', category: 'utility', language: 'English', status: 'pending', body: 'Please note {{1}} is closed on {{2}}. For anything urgent, call 911 or go to the nearest emergency department.', params: ['clinic', 'closure_date'], buttons: [], updatedAt: ago(60 * 20) },
    { id: 't7', name: 'login_code', category: 'authentication', language: 'English', status: 'approved', body: '{{1}} is your verification code. For your security, do not share this code.', params: ['code'], buttons: [], updatedAt: addDays(today, -120) },
    { id: 't8', name: 'visit_feedback', category: 'marketing', language: 'English', status: 'rejected', reason: 'Asks for a rating but gives no way to opt out of marketing messages.', body: 'How was your visit with {{1}}? Reply with a score from 1 to 5.', params: ['clinician'], buttons: [], updatedAt: addDays(today, -12) },
    { id: 't9', ...MISSED_TEMPLATE, updatedAt: addDays(today, -58) },
  ];
  const fill = (name, vars) => templates.find((t) => t.name === name).body.replace(/\{\{(\d+)\}\}/g, (_, i) => vars[Number(i) - 1] ?? '');

  const autoReplies = {
    away: { enabled: true, text: "Thanks for your message! We're closed right now and will reply as soon as we open at 8:30 am. For emergencies, please call 911." },
    greeting: { enabled: true, text: "Hi! You've reached Riverbend Family Practice on WhatsApp. How can we help today?" },
    rules: [
      { id: 'r1', keyword: 'hours', reply: 'We are open Monday to Friday 8:30 am–5 pm and Saturday 9 am–1 pm.', enabled: true },
      { id: 'r2', keyword: 'parking', reply: 'Free parking is available behind the building, entrance on Elm Avenue.', enabled: true },
      { id: 'r3', keyword: 'cancel', reply: 'No problem. Reply with the date of the appointment you want to cancel and we will confirm.', enabled: false },
    ],
  };
  const savedReplies = [
    { id: 's1', title: 'Opening hours', text: 'We are open Monday to Friday 8:30 am–5 pm and Saturday 9 am–1 pm.' },
    { id: 's2', title: 'Directions', text: 'We are at 214 Mill Street. Free parking behind the building, entrance on Elm Avenue.' },
    { id: 's3', title: 'What to bring', text: 'Please bring a photo ID, your insurance card and a list of any medicines you take.' },
    { id: 's4', title: 'Running late', text: 'Thanks for letting us know! If you will be more than 15 minutes late we may need to move your appointment.' },
    { id: 's5', title: 'Results', text: 'Your clinician will review your results and we will message you here as soon as they are ready.' },
  ];

  // ---- Conversations ---------------------------------------------------------
  const used = new Set();
  const take = (fn) => {
    const pool = patients.filter((p) => !used.has(p.id) && p.consent === 'opted_in' && fn(p));
    const p = pool[Math.floor(R() * pool.length)];
    used.add(p.id);
    return p;
  };
  const isKid = (p) => p.tags.includes('kids');
  const isAdult = (p) => !isKid(p) && yearsOld(p) >= 22 && yearsOld(p) < 72;

  function place(p, clinicianId, start, type, extra = {}) {
    const dur = TYPE_MINS[type];
    const end = start + dur * MIN;
    appointments = appointments.filter((a) => !(a.clinicianId === clinicianId && a.start < end && a.start + a.dur * MIN > start));
    const a = { id: nextId(), patientId: p.id, clinicianId, start, dur, type, reason: REASONS[type][0], source: 'whatsapp', status: 'booked', reminder: null, ...extra };
    appointments.push(a);
    return a;
  }

  const conversations = [];
  let mseq = 0;
  function conv(p, { labels = [], assignee = null, status = 'open', unread = 0, msgs }) {
    const messages = msgs.map(([dir, mins, text, x = {}]) => {
      const m = { id: `m${++mseq}`, dir, text, at: ago(mins) };
      if (dir !== 'in') m.authorId = x.author === undefined ? 'u1' : x.author;
      if (dir === 'out') m.status = x.status || 'read';
      if (x.template) m.template = x.template;
      if (x.buttons) m.buttons = x.buttons;
      if (x.auto) m.auto = true;
      return m;
    });
    const lastIn = [...messages].reverse().find((m) => m.dir === 'in');
    const c = { id: `cv${conversations.length + 1}`, patientId: p.id, assigneeId: assignee, labels, status, unread, lastInboundAt: lastIn ? lastIn.at : null, messages };
    conversations.push(c);
    return c;
  }

  const reminderSent = atTime(addDays(workday, -1), 11, 0);
  const reminderFor = (p, a) => [
    'out',
    minsAgo(reminderSent),
    fill('appointment_reminder', [p.first, clinName(a.clinicianId), longDay(a.start), time(a.start)]),
    { template: 'appointment_reminder', buttons: ['Confirm', 'Reschedule'], author: null, auto: true },
  ];

  const p1 = take((p) => isKid(p) && p.sex === 'M' && yearsOld(p) >= 2 && yearsOld(p) <= 10);
  const c1 = conv(p1, {
    labels: ['urgent', 'booking'],
    assignee: 'u1',
    unread: 2,
    msgs: [
      ['in', 14, `Hi, my son ${p1.first} has had a temperature of 39.4 since last night and now there's a rash on his chest.`],
      ['in', 9, 'Is there any chance Dr. Ortiz could see him today?'],
    ],
  });

  const p2 = take(isAdult);
  const a2 = place(p2, 'c1', isSat ? atTime(workday, 12, 15) : atTime(workday, 15, 40), 'Follow-up', {
    source: 'phone',
    reminder: { sentAt: reminderSent, state: 'reschedule' },
  });
  const c2 = conv(p2, {
    labels: ['reschedule'],
    assignee: 'u2',
    unread: 2,
    msgs: [reminderFor(p2, a2), ['in', 26, 'Reschedule'], ['in', 25, 'Sorry, something came up at work. Is there anything tomorrow morning instead?']],
  });

  const p3 = take(isAdult);
  place(p3, 'c5', atTime(openBefore(today, 2), 9, 0), 'Blood test', { status: 'done', delay: 3, source: 'phone' });
  conv(p3, { labels: ['results'], unread: 1, msgs: [['in', 38, 'Good morning! Are my blood test results back yet? I had them taken earlier this week.']] });

  const p4 = take(isAdult);
  conv(p4, { labels: ['billing', 'question'], unread: 1, msgs: [['in', 52, "Hello, do you accept Cigna? I'm switching insurance next month."]] });

  const p5 = take((p) => isAdult(p) && p.clinicianId === 'c1');
  p5.conditions = uniq([...p5.conditions, 'Asthma']);
  if (!p5.tags.includes('chronic')) p5.tags.push('chronic');
  conv(p5, {
    labels: ['prescription'],
    assignee: 'u1',
    unread: 1,
    msgs: [
      ['in', 95, 'Could I get a repeat prescription for my inhaler please? Nearly run out.'],
      ['out', 80, 'Of course! Dr. Nair will review it this afternoon. Which pharmacy should we send it to?', { author: 'u1' }],
      ['in', 61, 'The one on Mill Street please. Thank you!'],
    ],
  });

  const p6 = take(isAdult);
  place(p6, 'c1', atTime(workday, 10, 45), 'Follow-up', { status: 'confirmed', reminder: { sentAt: reminderSent, state: 'confirmed' } });
  conv(p6, {
    assignee: 'u2',
    msgs: [
      ['in', 18, 'Running about 10 minutes late, so sorry! Traffic on the bridge 🙈'],
      ['out', 16, 'No problem, thanks for letting us know. See you soon!', { author: 'u2' }],
    ],
  });

  const p7 = take((p) => isAdult(p) && p.sex === 'F');
  conv(p7, { labels: ['booking'], assignee: 'u2', unread: 1, msgs: [['in', 74, 'Hi! Can I book flu shots for me and my husband? Any weekday next week after 4 pm works for us.']] });

  const p8 = take(isAdult);
  const a8 = place(p8, 'c1', atTime(workday, 9, 20), 'Consultation', { status: 'done', delay: 4, reminder: { sentAt: reminderSent, state: 'confirmed' } });
  conv(p8, {
    status: 'resolved',
    msgs: [
      reminderFor(p8, a8),
      ['in', minsAgo(reminderSent) - 24, 'Confirm'],
      ['out', minsAgo(reminderSent) - 24, `Thanks ${p8.first}, you're confirmed for ${time(a8.start)} tomorrow. See you then!`, { author: null, auto: true }],
    ],
  });

  const p9 = take(isAdult);
  conv(p9, {
    status: 'resolved',
    msgs: [
      ['in', 2900, 'Is there parking at the clinic?'],
      ['out', 2890, 'Yes! Free parking behind the building, entrance on Elm Avenue.', { author: 'u2' }],
      ['in', 2885, 'Perfect, thanks!'],
    ],
  });

  const p10 = take(isAdult);
  conv(p10, {
    labels: ['question'],
    assignee: 'u3',
    msgs: [
      ['in', 130, 'Hi, I need a sick note for Monday and Tuesday. I saw Dr. Brandt on Monday.'],
      ['note', 115, 'Asked Dr. Brandt to sign it between patients.', { author: 'u3' }],
      ['out', 112, "We've asked Dr. Brandt to sign it and will send it here today.", { author: 'u3', status: 'delivered' }],
    ],
  });

  const p11 = take(isAdult);
  Object.assign(p11, { tags: ['new'], createdAt: ago(200), lastCheckup: null, notes: [], conditions: [], allergies: [], clinicianId: 'c1', consentAt: ago(200) });
  appointments = appointments.filter((a) => a.patientId !== p11.id);
  const c11 = conv(p11, {
    labels: ['question'],
    unread: 1,
    msgs: [
      ['in', 200, "Hello! We've just moved to Riverbend. Are you taking new patients? We're a family of four."],
      ['out', 200, autoReplies.away.text, { author: null, auto: true }],
    ],
  });

  const p12 = take(isAdult);
  conv(p12, {
    status: 'resolved',
    msgs: [
      ['in', 1600, 'Thank you Dr. Kobayashi, the cream is really working!'],
      ['out', 1590, "So glad to hear it! We'll pass that on 😊", { author: 'u1' }],
    ],
  });

  const p13 = take((p) => isKid(p) && p.sex === 'F' && yearsOld(p) >= 1);
  let tue = 2;
  while (new Date(addDays(today, tue)).getDay() !== 2) tue++;
  const a13 = place(p13, 'c2', atTime(addDays(today, tue), 9, 40), 'Vaccination', { status: 'confirmed' });
  conv(p13, {
    labels: ['booking'],
    assignee: 'u1',
    status: 'resolved',
    msgs: [
      ['in', 300, `Hi, can Dr. Ortiz see my daughter ${p13.first} for her vaccines next week?`],
      ['out', 291, `Of course! We have ${weekday(a13.start)} at ${time(a13.start)} or Wednesday at 3:20 PM. Which suits you better?`, { author: 'u1' }],
      ['in', 286, `${weekdayLong(a13.start)} please 🙏`],
      ['out', 284, `Booked ✅ ${weekdayLong(a13.start)} at ${time(a13.start)} with Dr. Ortiz. We'll send a reminder the day before.`, { author: 'u1' }],
    ],
  });

  const p14 = take(isAdult);
  conv(p14, {
    labels: ['results'],
    assignee: 'u2',
    msgs: [
      ['out', 7200, fill('results_available', [p14.first, clinName(p14.clinicianId)]), { template: 'results_available', author: 'u2' }],
      ['in', 7180, "Thanks, I'll call tomorrow to book a time."],
    ],
  });

  // ---- Broadcasts & notifications -------------------------------------------
  const optedIn = (f) => patients.filter((p) => p.consent === 'opted_in' && f(p)).length;
  const statsFor = (sent, r) => ({
    sent,
    delivered: Math.round(sent * r[0]),
    read: Math.round(sent * r[1]),
    replied: Math.round(sent * r[2]),
    booked: Math.round(sent * r[3]),
  });
  const broadcasts = [
    { id: 'b1', name: 'Yearly review recall', templateId: 't3', audience: 'recall', status: 'scheduled', scheduledAt: atTime(nextOpen(today), 9, 0), createdAt: addDays(today, -3) },
    { id: 'b2', name: 'Flu vaccine week', templateId: 't4', audience: 'tag:senior', status: 'sent', sentAt: atTime(addDays(today, -9), 10, 0), createdAt: addDays(today, -10), stats: statsFor(optedIn((p) => p.tags.includes('senior')), [0.97, 0.86, 0.27, 0.19]) },
    { id: 'b3', name: 'Kids winter vaccines', templateId: 't4', audience: 'tag:kids', status: 'draft', createdAt: addDays(today, -1) },
    { id: 'b4', name: 'Chronic care check-in', templateId: 't3', audience: 'tag:chronic', status: 'sent', sentAt: atTime(addDays(today, -23), 9, 30), createdAt: addDays(today, -24), stats: statsFor(optedIn((p) => p.tags.includes('chronic')), [0.98, 0.88, 0.31, 0.22]) },
    { id: 'b5', name: 'Holiday opening hours', templateId: 't6', audience: 'all', status: 'draft', createdAt: ago(60 * 20) },
  ];

  const name = (p) => `${p.first} ${p.last}`;
  const notifications = [
    { id: 'n1', at: ago(9), text: `${name(p1)}: high temperature and a rash, asked to be seen today`, href: `#/inbox/${c1.id}`, read: false, ico: 'alert', tone: 'red' },
    { id: 'n2', at: ago(25), text: `${name(p2)} asked to reschedule their follow-up`, href: `#/inbox/${c2.id}`, read: false, ico: 'calendar', tone: 'violet' },
    { id: 'n3', at: ago(200), text: `New patient enquiry from ${name(p11)}`, href: `#/inbox/${c11.id}`, read: false, ico: 'userPlus', tone: 'indigo' },
    { id: 'n4', at: ago(60 * 20), text: 'Template holiday_closure is waiting for review by Meta', href: '#/campaigns/templates', read: true, ico: 'template', tone: 'amber' },
    { id: 'n5', at: ago(60 * 26), text: `Flu vaccine week: ${broadcasts[1].stats.booked} bookings from the broadcast so far`, href: '#/campaigns', read: true, ico: 'megaphone', tone: 'green' },
  ];

  return {
    v: 1,
    rev: 0,
    baseDay: today,
    clinic,
    whatsapp: {
      connected: true,
      displayName: clinic.name,
      number: clinic.phone,
      verified: true,
      quality: 'high',
      tier: '1K',
      wabaId: '104839275610384',
      phoneId: '228374659102837',
      webhookUrl: 'https://api.riverbend.example/webhooks/whatsapp',
      verifyToken: 'rb-7f3k2m9q4t',
      fields: ['messages', 'message_template_status_update'],
      checklist: [true, true, true, false, false, true],
      simulate: true,
    },
    reminders: structuredClone(REMINDER_DEFAULTS),
    autoReplies,
    savedReplies,
    privacy: { requireOptIn: true, hideClinical: false, retentionMonths: 24, optOutWords: 'STOP, UNSUBSCRIBE', lastCleanup: null },
    team,
    clinicians,
    patients,
    appointments,
    conversations,
    templates,
    broadcasts,
    notifications,
    meta: { userId: 'u1' },
  };
}
