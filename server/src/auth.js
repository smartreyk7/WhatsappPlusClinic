// Staff sign-in (B4, ADR-001 §8): email and password, an opaque session token in an httpOnly
// cookie (only its hash is stored), lockout after repeated wrong passwords, and an audit log.
import argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { inClinic } from './db.js';

export const COOKIE = 'wpp_session';
const IDLE = '12 hours';
const MAX_DAYS = 30;
const LOCK_AFTER = 10;

const sha = (token) => createHash('sha256').update(token).digest('hex');
export const hashPassword = (pw) => argon2.hash(pw, { type: argon2.argon2id });
// Checked when the email is unknown, so a wrong email takes as long as a wrong password.
const DUMMY = await hashPassword(randomBytes(16).toString('hex'));

export async function audit(db, action, { clinicId = null, userId = null, detail = null, ip = null } = {}) {
  await db.query('INSERT INTO audit_log (clinic_id, user_id, action, detail, ip) VALUES ($1, $2, $3, $4, $5)', [clinicId, userId, action, detail && JSON.stringify(detail), ip]);
}

/** The signed-in person for this request, or null. Their access is read fresh, so a change applies at once. */
async function sessionOf(pool, req) {
  const token = req.cookies[COOKIE];
  if (!token) return null;
  const s = (await pool.query(
    `SELECT s.id, s.user_id, s.clinic_id, s.last_seen_at, u.name, u.email, c.name AS clinic_name
     FROM sessions s JOIN users u ON u.id = s.user_id JOIN clinics c ON c.id = s.clinic_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND s.last_seen_at > now() - $2::interval`,
    [sha(token), IDLE],
  )).rows[0];
  if (!s) return null;
  const m = await inClinic(pool, s.clinic_id, async (db) => (await db.query("SELECT access FROM memberships WHERE user_id = $1 AND status = 'active'", [s.user_id])).rows[0]);
  if (!m) return null;
  if (Date.now() - s.last_seen_at > 5 * 60_000) await pool.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [s.id]);
  return { id: s.id, userId: s.user_id, clinicId: s.clinic_id, access: m.access, user: { id: s.user_id, name: s.name, email: s.email }, clinic: { id: s.clinic_id, name: s.clinic_name } };
}

/** preHandler for every route that needs a signed-in person. Writes must come from this site. */
export const requireSession = (pool) => async (req, reply) => {
  const origin = req.headers.origin;
  if (req.method !== 'GET' && origin && URL.parse(origin)?.host !== req.headers.host) return reply.code(403).send({ message: 'Refused: this request came from another site.' });
  req.session = await sessionOf(pool, req);
  if (!req.session) return reply.code(401).send({ message: 'Please sign in.' });
};

const view = (s) => ({ user: s.user, clinic: s.clinic, access: s.access });

export function authRoutes(app, pool) {
  const signedIn = requireSession(pool);

  app.post('/api/v1/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) return reply.code(400).send({ message: 'Enter your email and password.' });
    const u = (await pool.query('SELECT id, name, email, password_hash, locked_until FROM users WHERE lower(email) = lower($1)', [email.trim()])).rows[0];
    const ok = await argon2.verify(u?.password_hash || DUMMY, password).catch(() => false);
    if (u?.locked_until > new Date()) {
      await audit(pool, 'sign_in_locked', { userId: u.id, ip: req.ip });
      return reply.code(429).send({ message: 'Too many wrong passwords. Try again in 15 minutes.' });
    }
    if (!u?.password_hash || !ok) {
      if (u) {
        await pool.query(
          // A lock that has ended starts the count again, so one typo afterwards doesn't lock again.
          `UPDATE users SET failed_logins = CASE WHEN locked_until < now() THEN 1 ELSE failed_logins + 1 END,
             locked_until = CASE WHEN locked_until < now() OR failed_logins + 1 < $2 THEN NULL ELSE now() + interval '15 minutes' END WHERE id = $1`,
          [u.id, LOCK_AFTER],
        );
      }
      await audit(pool, 'sign_in_failed', { userId: u?.id, ip: req.ip, detail: { email: email.trim().toLowerCase() } });
      return reply.code(401).send({ message: "That email and password don't match." });
    }
    const clinics = await inClinic(pool, '', async (db) => (await db.query(
      "SELECT m.clinic_id, c.name FROM memberships m JOIN clinics c ON c.id = m.clinic_id WHERE m.user_id = $1 AND m.status = 'active' ORDER BY c.created_at", [u.id],
    )).rows, u.id);
    if (!clinics.length) return reply.code(403).send({ message: "You're not on a clinic's team yet. Ask your clinic's admin to invite you." });
    // shortcut: signs in to the person's first clinic; choosing between clinics comes with B4b.
    const clinicId = clinics[0].clinic_id;
    const token = randomBytes(32).toString('base64url');
    await pool.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [u.id]);
    await pool.query(`INSERT INTO sessions (token_hash, user_id, clinic_id, expires_at, user_agent) VALUES ($1, $2, $3, now() + interval '${MAX_DAYS} days', $4)`,
      [sha(token), u.id, clinicId, String(req.headers['user-agent'] || '').slice(0, 300)]);
    await audit(pool, 'sign_in', { clinicId, userId: u.id, ip: req.ip });
    reply.setCookie(COOKIE, token, { path: '/api', httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: MAX_DAYS * 86400 });
    req.cookies[COOKIE] = token;
    return view(await sessionOf(pool, req));
  });

  app.post('/api/v1/auth/logout', { preHandler: signedIn }, async (req, reply) => {
    await pool.query('DELETE FROM sessions WHERE id = $1', [req.session.id]);
    await audit(pool, 'sign_out', { clinicId: req.session.clinicId, userId: req.session.userId, ip: req.ip });
    reply.clearCookie(COOKIE, { path: '/api' });
    return { ok: true };
  });

  app.get('/api/v1/session', { preHandler: signedIn }, async (req) => view(req.session));
  return signedIn;
}
