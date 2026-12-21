// Set a staff member's password from the command line (local testing until invites arrive in B4b).
// Usage: npm run set-password -- <email> [password]   (no password: a random one is made and printed once)
import { randomBytes } from 'node:crypto';
import { connect } from './db.js';
import { hashPassword } from './auth.js';

const [email, given] = process.argv.slice(2);
if (!email) {
  console.error('Usage: npm run set-password -- <email> [password]');
  process.exit(1);
}
const password = given || randomBytes(9).toString('base64url');
if (password.length < 10) {
  console.error('Use at least 10 characters.');
  process.exit(1);
}
const pool = connect();
try {
  const { rowCount } = await pool.query('UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE lower(email) = lower($1)', [email, await hashPassword(password)]);
  if (!rowCount) throw new Error(`No one has the email ${email}.`);
  console.log(given ? `Password set for ${email}.` : `Password for ${email}: ${password}`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
