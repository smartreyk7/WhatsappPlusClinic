-- The clinic data the demo keeps in the browser, one table per kind (ADR-001 §4).
-- Sign-in (sessions, invites, audit log), webhook events and jobs come with B4, B6 and B8.
-- Every table holding clinic data has clinic_id, and row-level security limits each
-- connection to the clinic named in the setting app.clinic_id.

CREATE TABLE clinics (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  phone text NOT NULL,
  email text,
  address text,
  region text NOT NULL CHECK (region IN ('us', 'in')),
  timezone text NOT NULL,
  slot_mins int NOT NULL DEFAULT 15 CHECK (slot_mins BETWEEN 5 AND 60),
  hours jsonb NOT NULL,          -- [{closed, open, close}] Sunday..Saturday, as the demo
  settings jsonb NOT NULL,       -- {reminders, autoReplies, savedReplies, privacy}
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  name text NOT NULL,
  password_hash text,            -- null until the person sets one (B4)
  totp_secret_enc bytea,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email ON users (lower(email));

CREATE TABLE memberships (
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  access text NOT NULL CHECK (access IN ('Admin', 'Member', 'Clinician')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active')),
  job_title text,
  PRIMARY KEY (clinic_id, user_id)
);

CREATE TABLE whatsapp_accounts (
  clinic_id uuid PRIMARY KEY REFERENCES clinics ON DELETE CASCADE,
  connected boolean NOT NULL DEFAULT false,
  display_name text,
  number text,
  verified boolean NOT NULL DEFAULT false,
  quality text,
  tier text,
  waba_id text,
  phone_number_id text,
  webhook_url text,
  verify_token text,
  fields text[] NOT NULL DEFAULT '{}',
  checklist jsonb NOT NULL DEFAULT '[]',
  access_token_enc bytea
);

CREATE TABLE clinicians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  user_id uuid REFERENCES users ON DELETE SET NULL,
  name text NOT NULL,
  short_name text NOT NULL,
  role text,
  room text,
  color int NOT NULL CHECK (color BETWEEN 1 AND 8),
  days int[] NOT NULL DEFAULT '{}'
);

CREATE TABLE patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  first_name text NOT NULL,
  last_name text NOT NULL,
  sex text,
  dob date,
  phone text NOT NULL,
  email text,
  language text,
  city text,
  clinician_id uuid REFERENCES clinicians ON DELETE SET NULL,
  tags text[] NOT NULL DEFAULT '{}',
  consent text NOT NULL CHECK (consent IN ('opted_in', 'pending', 'opted_out')),
  consent_at timestamptz,
  allergies text[] NOT NULL DEFAULT '{}',
  conditions text[] NOT NULL DEFAULT '{}',
  last_checkup timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX patients_clinic ON patients (clinic_id, last_name, first_name);

CREATE TABLE consent_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patients ON DELETE CASCADE,
  consent text NOT NULL CHECK (consent IN ('opted_in', 'pending', 'opted_out')),
  at timestamptz NOT NULL,
  source text NOT NULL,          -- import, staff, stop_word, form
  by_user uuid REFERENCES users ON DELETE SET NULL
);

CREATE TABLE patient_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patients ON DELETE CASCADE,
  at timestamptz NOT NULL,
  author_id uuid REFERENCES users ON DELETE SET NULL,
  text text NOT NULL
);

CREATE TABLE appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patients ON DELETE CASCADE,
  clinician_id uuid NOT NULL REFERENCES clinicians,
  start_at timestamptz NOT NULL,
  dur_mins int NOT NULL CHECK (dur_mins > 0),
  type text NOT NULL,
  reason text,
  source text,
  status text NOT NULL CHECK (status IN ('booked', 'confirmed', 'arrived', 'in_consult', 'done', 'no_show', 'cancelled')),
  start_delay_mins int,
  arrived_at timestamptz,
  called_at timestamptz,
  finished_at timestamptz,
  reminder_sent_at timestamptz,
  reminder_state text CHECK (reminder_state IN ('sent', 'delivered', 'read', 'confirmed', 'reschedule', 'failed')),
  missed_sent boolean NOT NULL DEFAULT false
);
CREATE INDEX appointments_day ON appointments (clinic_id, start_at);
CREATE INDEX appointments_patient ON appointments (clinic_id, patient_id, start_at);

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patients ON DELETE CASCADE,
  assignee_id uuid REFERENCES users ON DELETE SET NULL,
  labels text[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('open', 'resolved')),
  pinned boolean NOT NULL DEFAULT false,
  unread int NOT NULL DEFAULT 0,
  last_inbound_at timestamptz,
  UNIQUE (clinic_id, patient_id)
);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations ON DELETE CASCADE,
  dir text NOT NULL CHECK (dir IN ('in', 'out', 'note')),
  text text NOT NULL,
  at timestamptz NOT NULL,
  author_id uuid REFERENCES users ON DELETE SET NULL,
  status text CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed')),
  template text,
  buttons jsonb,
  auto boolean NOT NULL DEFAULT false,
  wamid text UNIQUE              -- Meta's message ID (B5, B6)
);
CREATE INDEX messages_conversation ON messages (conversation_id, at);

CREATE TABLE templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  name text NOT NULL,
  category text NOT NULL,
  language text NOT NULL,
  status text NOT NULL,
  header text,
  body text NOT NULL,
  footer text,
  params text[] NOT NULL DEFAULT '{}',
  buttons jsonb NOT NULL DEFAULT '[]',
  reason text,                   -- why Meta rejected it
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, name)
);

CREATE TABLE broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  name text NOT NULL,
  template_id uuid REFERENCES templates ON DELETE SET NULL,
  audience text NOT NULL,
  fill jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('draft', 'scheduled', 'sending', 'sent')),
  scheduled_at timestamptz,
  started_at timestamptz,
  sent_at timestamptz,
  total int,
  progress int,
  stats jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  at timestamptz NOT NULL,
  text text NOT NULL,
  href text,
  icon text,
  tone text,
  read boolean NOT NULL DEFAULT false
);
CREATE INDEX notifications_clinic ON notifications (clinic_id, at DESC);

CREATE TABLE activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics ON DELETE CASCADE,
  at timestamptz NOT NULL,
  by_user uuid REFERENCES users ON DELETE SET NULL,
  icon text,
  text text NOT NULL,            -- may hold {p}, filled with the patient's name
  patient_id uuid REFERENCES patients ON DELETE SET NULL,
  href text
);
CREATE INDEX activity_clinic ON activity (clinic_id, at DESC);

-- Row-level security: a second guard behind the WHERE clinic_id = … in every query.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['memberships', 'whatsapp_accounts', 'clinicians', 'patients', 'consent_events',
    'patient_notes', 'appointments', 'conversations', 'messages', 'templates', 'broadcasts', 'notifications', 'activity']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY clinic_only ON %I
      USING (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid)
      WITH CHECK (clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
