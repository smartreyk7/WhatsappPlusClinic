import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { connect } from './db.js';

const DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

/** Apply the numbered .sql files in server/migrations that haven't run yet, each in its own transaction. */
export async function migrate(pool) {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, run_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const files = (await readdir(DIR)).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  const ran = [];
  for (const f of files.filter((x) => !done.has(x))) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(await readFile(DIR + f, 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
      await client.query('COMMIT');
      ran.push(f);
    } catch (e) {
      await client.query('ROLLBACK');
      throw new Error(`Migration ${f} failed: ${e.message}`);
    } finally {
      client.release();
    }
  }
  return { ran, total: files.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pool = connect();
  const { ran, total } = await migrate(pool);
  console.log(ran.length ? `Ran ${ran.join(', ')}.` : 'Nothing to run.', `${total} migrations in all.`);
  await pool.end();
}
