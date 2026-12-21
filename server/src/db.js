import pg from 'pg';

/** A connection pool for the database in `url` (DATABASE_URL by default). */
export function connect(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is not set. Copy server/.env.example to server/.env and fill it in.');
  return new pg.Pool({ connectionString: url, max: 10 });
}

/**
 * Run fn(client) in one transaction with row-level security set to this clinic.
 * Every query on clinic data goes through here, so a query can only see its own clinic.
 * With clinicId '' and a userId, only that person's memberships are visible (sign-in).
 */
export async function inClinic(pool, clinicId, fn, userId = '') {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // app.user_id lets sign-in list one person's own memberships before a clinic is chosen.
    await client.query("SELECT set_config('app.clinic_id', $1, true), set_config('app.user_id', $2, true)", [clinicId, userId]);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
