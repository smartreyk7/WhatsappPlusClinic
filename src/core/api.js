// Live mode (B3): the local server holds the data. Vite passes /api through to it, so calls
// stay on this site and the session cookie goes with them.
async function call(method, path, body) {
  const json = body && JSON.stringify(body);
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: json ? { 'content-type': 'application/json' } : {},
    body: json,
    // Lets the last save (or letting go of a lock) finish when the tab closes; browsers allow this for small requests.
    keepalive: method !== 'GET' && (json?.length ?? 0) < 60_000,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || `The server answered ${res.status}.`), { status: res.status, body: data });
  return data;
}

/** The signed-in person ({user, clinic, access}), or null. */
export const getSession = () => call('GET', '/session').catch((e) => (e.status === 401 ? null : Promise.reject(e)));
export const signIn = (email, password) => call('POST', '/auth/login', { email, password });
export const signOut = () => call('POST', '/auth/logout');
export const loadAll = () => call('GET', '/bootstrap');
export const saveChanges = (changes) => call('POST', '/sync', changes);
// Visits the bootstrap left out: {from, to} (ms, `to` not included) or {patient}.
export const fetchAppointments = (params) => call('GET', `/appointments?${new URLSearchParams(params)}`);
// The Edit patient form's lock (B3b): 409 means someone else holds it; e.body says who.
export const lockPatient = (id, takeover = false) => call('POST', `/patients/${id}/lock`, { takeover });
export const beatPatient = (id, active) => call('POST', `/patients/${id}/lock/beat`, { active });
export const unlockPatient = (id) => call('DELETE', `/patients/${id}/lock`);

// Lists of records inside a record: only their new or changed items are sent.
const CHILDREN = new Set(['notes', 'messages']);
// Lists of words: only what was added and removed, so two people tagging at once both keep theirs.
const WORD_SETS = new Set(['tags', 'labels']);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function changedFields(old, r) {
  const row = { id: r.id };
  for (const key of new Set([...Object.keys(old), ...Object.keys(r)])) {
    if (same(old[key], r[key])) continue;
    if (CHILDREN.has(key)) {
      const before = new Map((old[key] || []).map((c) => [c.id, JSON.stringify(c)]));
      row[key] = (r[key] || []).filter((c) => before.get(c.id) !== JSON.stringify(c));
    } else if (WORD_SETS.has(key)) {
      const [was, now] = [old[key] || [], r[key] || []];
      row[key] = { add: now.filter((x) => !was.includes(x)), remove: was.filter((x) => !now.includes(x)) };
    } else row[key] = r[key] ?? null;
  }
  return row;
}

// What the server stores per record (by id) and as whole settings.
const LISTS = ['team', 'clinicians', 'templates', 'patients', 'appointments', 'conversations', 'broadcasts', 'notifications', 'activity'];
const SETTINGS = ['clinic', 'whatsapp', 'reminders', 'autoReplies', 'privacy', 'savedReplies'];

/** Each record as text, to tell later which ones changed. */
export function snapshot(s) {
  const snap = {};
  for (const k of LISTS) snap[k] = new Map(s[k].map((r) => [r.id, JSON.stringify(r)]));
  for (const k of SETTINGS) snap[k] = JSON.stringify(s[k]);
  return snap;
}

/**
 * What changed between two snapshots of s, as the server's /sync takes it; null when nothing did.
 * New records go whole (upsert); changed ones carry only their changed fields (patch), so two
 * people changing different things on one record both keep their change. Team members go whole.
 */
export function changes(prev, next, s) {
  const out = { upsert: {}, patch: {}, remove: {}, settings: {} };
  let any = false;
  const add = (where, k, rec) => ((where[k] ||= []).push(rec), (any = true));
  for (const k of LISTS) {
    for (const r of s[k]) {
      const was = prev[k].get(r.id);
      if (was === next[k].get(r.id)) continue;
      if (!was || k === 'team') add(out.upsert, k, r);
      else add(out.patch, k, changedFields(JSON.parse(was), r));
    }
    const gone = [...prev[k].keys()].filter((id) => !next[k].has(id));
    if (gone.length) (out.remove[k] = gone), (any = true);
  }
  for (const k of SETTINGS) if (prev[k] !== next[k]) (out.settings[k] = s[k]), (any = true);
  return any ? out : null;
}
