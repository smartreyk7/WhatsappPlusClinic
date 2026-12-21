import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { fileURLToPath } from 'node:url';
import { connect, inClinic } from './db.js';
import { migrate } from './migrate.js';
import { authRoutes, audit } from './auth.js';
import { bootstrap, findAppointments, applyChanges, Refused } from './data.js';
import { lockRoutes, assertLocks } from './locks.js';

/** The HTTP app. The pool is passed in so the self-check can use its own database. */
export function buildApp(pool) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' && { level: 'info' } });

  app.get('/api/v1/health', async (req, reply) => {
    try {
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM schema_migrations');
      return { ok: true, database: 'up', migrations: rows[0].n };
    } catch (e) {
      req.log.error(e);
      return reply.code(503).send({ ok: false, database: 'down', message: 'The database is not reachable.' });
    }
  });

  app.register(cookie);
  app.register(rateLimit, { global: false });
  // Registered after the plugins above, so the routes get cookies and their rate limits.
  app.register(async (api) => {
    const signedIn = authRoutes(api, pool);
    lockRoutes(api, pool, signedIn);
    api.get('/api/v1/bootstrap', { preHandler: signedIn }, async (req) => {
      const { clinicId, userId } = req.session;
      return inClinic(pool, clinicId, (db) => bootstrap(db, clinicId, userId));
    });
    // Visits older or newer than bootstrap's window: ?from=<ms>&to=<ms> (at most 400 days) or ?patient=<id>.
    api.get('/api/v1/appointments', { preHandler: signedIn }, async (req) => inClinic(pool, req.session.clinicId, (db) => findAppointments(db, req.query)));
    api.post('/api/v1/sync', { preHandler: signedIn, bodyLimit: 10 * 1024 * 1024 }, async (req) => {
      const { clinicId, userId } = req.session;
      await inClinic(pool, clinicId, async (db) => {
        await assertLocks(db, userId, req.body?.patch?.patients);
        await audit(db, 'save', { clinicId, userId, ip: req.ip, detail: await applyChanges(db, req.session, req.body) });
      });
      return { ok: true };
    });
  });

  app.setErrorHandler((e, req, reply) => {
    if (e instanceof Refused) return reply.code(e.status).send({ message: e.message });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ message: e.message });
    // Another visit took the slot first (the booking overlap rule).
    if (e.code === '23P01') return reply.code(409).send({ message: 'That time was just taken. Pick another one.' });
    // Wrong data (22…), a broken database rule (23…) or another clinic's row (42501): the change is refused, nothing is saved.
    if (/^(22|23)/.test(e.code || '')) return reply.code(400).send({ message: `The change was refused: ${e.message}` });
    if (e.code === '42501') return reply.code(403).send({ message: 'The change was refused: that record belongs to another clinic.' });
    req.log.error(e);
    return reply.code(500).send({ message: 'Something went wrong on the server. Nothing was saved.' });
  });
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pool = connect();
  const { ran, total } = await migrate(pool);
  const app = buildApp(pool);
  if (ran.length) app.log.info(`Ran migrations: ${ran.join(', ')}`);
  app.log.info(`${total} migrations applied`);
  // Local only for now: listen on this computer, not the network.
  await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT) || 8787 });
}
