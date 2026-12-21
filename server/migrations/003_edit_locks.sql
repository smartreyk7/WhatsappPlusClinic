-- Who has a patient open in the Edit patient form (B3b). One row per patient; a row whose
-- browser stopped sending heartbeats (seen_at) no longer counts and can be taken silently.

CREATE TABLE edit_locks (
  patient_id uuid PRIMARY KEY REFERENCES patients ON DELETE CASCADE,
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  opened_at timestamptz NOT NULL DEFAULT now(),
  active_at timestamptz NOT NULL DEFAULT now(),  -- the holder's last typing or click
  seen_at timestamptz NOT NULL DEFAULT now()     -- the holder's browser's last heartbeat
);

ALTER TABLE edit_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE edit_locks FORCE ROW LEVEL SECURITY;
CREATE POLICY clinic_only ON edit_locks
  USING (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid)
  WITH CHECK (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid);
