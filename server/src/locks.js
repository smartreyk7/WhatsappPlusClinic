// The edit lock on the Edit patient form (B3b): who is editing a patient, take-over after
// 5 idle minutes, and the save rule that keeps everyone else off the patient's details.
import { inClinic } from './db.js';
import { Refused, DETAIL_FIELDS, patientRecord } from './data.js';

export const IDLE_TAKEOVER_SECS = 300; // no typing or clicking for 5 minutes: others may take over
export const GONE_SECS = 90; // no heartbeat for 90 s: the browser is gone, the lock no longer counts

/** The live holder of a patient's lock, or undefined. */
const holder = async (db, pid) => (await db.query(
  `SELECT l.user_id, u.name, l.opened_at, extract(epoch FROM now() - l.active_at)::int AS idle
   FROM edit_locks l JOIN users u ON u.id = l.user_id
   WHERE l.patient_id = $1 AND l.seen_at > now() - make_interval(secs => $2)`,
  [pid, GONE_SECS],
)).rows[0];

/** Refuse detail-field changes to a patient someone else has open in the Edit patient form. Runs inside inClinic. */
export async function assertLocks(db, userId, patches = []) {
  const ids = patches.filter((p) => Object.keys(p).some((k) => DETAIL_FIELDS.has(k))).map((p) => p.id);
  if (!ids.length) return;
  const { rows } = await db.query(
    `SELECT u.name FROM edit_locks l JOIN users u ON u.id = l.user_id
     WHERE l.patient_id = ANY($1::uuid[]) AND l.user_id <> $2 AND l.seen_at > now() - make_interval(secs => $3) LIMIT 1`,
    [ids, userId, GONE_SECS],
  );
  if (rows.length) throw new Refused(409, `${rows[0].name} is editing this patient now.`);
}

export function lockRoutes(api, pool, signedIn) {
  api.post('/api/v1/patients/:id/lock', { preHandler: signedIn }, async (req, reply) => {
    const { clinicId, userId } = req.session;
    const pid = req.params.id;
    const takeover = req.body?.takeover === true;
    const out = await inClinic(pool, clinicId, async (db) => {
      // One statement, so two people taking over at once can't both win.
      const got = await db.query(
        `INSERT INTO edit_locks (patient_id, clinic_id, user_id) VALUES ($1, $2, $3)
         ON CONFLICT (patient_id) DO UPDATE SET user_id = EXCLUDED.user_id, active_at = now(), seen_at = now(),
           opened_at = CASE WHEN edit_locks.user_id = EXCLUDED.user_id THEN edit_locks.opened_at ELSE now() END
         WHERE edit_locks.user_id = EXCLUDED.user_id
           OR edit_locks.seen_at < now() - make_interval(secs => $5)
           OR ($4 AND edit_locks.active_at < now() - make_interval(secs => $6))
         RETURNING user_id`,
        [pid, clinicId, userId, takeover, GONE_SECS, IDLE_TAKEOVER_SECS],
      );
      if (got.rowCount) {
        const patient = await patientRecord(db, pid);
        if (!patient) throw new Refused(404, 'That patient no longer exists.'); // also rolls the lock back
        return { status: 200, body: { held: true, patient } };
      }
      const h = await holder(db, pid);
      if (!h) throw new Refused(409, 'Someone else just opened this patient. Try again.');
      return { status: 409, body: { by: { id: h.user_id, name: h.name }, since: h.opened_at.getTime(), idleSecs: h.idle, canTakeOver: h.idle >= IDLE_TAKEOVER_SECS } };
    });
    return reply.code(out.status).send(out.body);
  });

  api.post('/api/v1/patients/:id/lock/beat', { preHandler: signedIn }, async (req, reply) => {
    const { clinicId, userId } = req.session;
    const out = await inClinic(pool, clinicId, async (db) => {
      const kept = await db.query(
        'UPDATE edit_locks SET seen_at = now(), active_at = CASE WHEN $3 THEN now() ELSE active_at END WHERE patient_id = $1 AND user_id = $2',
        [req.params.id, userId, req.body?.active === true],
      );
      if (kept.rowCount) return { status: 200, body: { held: true } };
      // Taken over, or let go from another tab (takenBy null: the client takes it again).
      const r = (await db.query('SELECT u.name, l.opened_at FROM edit_locks l JOIN users u ON u.id = l.user_id WHERE l.patient_id = $1', [req.params.id])).rows[0];
      return { status: 409, body: { takenBy: r ? { name: r.name } : null, at: r ? r.opened_at.getTime() : null } };
    });
    return reply.code(out.status).send(out.body);
  });

  api.delete('/api/v1/patients/:id/lock', { preHandler: signedIn }, async (req) => {
    const { clinicId, userId } = req.session;
    await inClinic(pool, clinicId, (db) => db.query('DELETE FROM edit_locks WHERE patient_id = $1 AND user_id = $2', [req.params.id, userId]));
    return { ok: true };
  });
}
