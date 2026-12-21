-- Sign-in (B4): sessions, lockout after repeated wrong passwords, and an audit log.
-- These tables are read only by the server, before a clinic is known, so they have no
-- row-level security; every query on them names the session or user it is about.

ALTER TABLE users
  ADD COLUMN failed_logins int NOT NULL DEFAULT 0,
  ADD COLUMN locked_until timestamptz;

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,        -- sha256 of the cookie value; the token itself is never stored
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  user_agent text
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  clinic_id uuid REFERENCES clinics ON DELETE CASCADE,
  user_id uuid REFERENCES users ON DELETE SET NULL,
  action text NOT NULL,                   -- sign_in, sign_in_failed, sign_out, save
  detail jsonb,
  ip text
);
CREATE INDEX audit_log_clinic ON audit_log (clinic_id, at DESC);

-- The activity log fills {p} with a name ("replied to {p}"): keep that text. B2 read it as a patient id.
ALTER TABLE activity ADD COLUMN subject text;

-- Sign-in must find a person's clinics before one is chosen: with app.user_id set (and no
-- clinic), a connection sees only that person's own memberships.
CREATE POLICY own_memberships ON memberships FOR SELECT
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
