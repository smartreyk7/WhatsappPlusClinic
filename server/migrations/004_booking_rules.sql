-- No two live visits for one clinician may overlap (B3c). A cancelled or no-show visit frees its slot.
-- btree_gist lets one index compare ids with = and time ranges with &&.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- timestamptz + interval is only "stable" to Postgres (a day or month part depends on the time zone), which an
-- index may not use. Minutes have no such part, so this is safe to mark immutable.
CREATE OR REPLACE FUNCTION visit_end(start_at timestamptz, dur_mins int) RETURNS timestamptz
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT start_at + dur_mins * interval '1 minute' $$;

ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap EXCLUDE USING gist (
  clinic_id WITH =,
  clinician_id WITH =,
  tstzrange(start_at, visit_end(start_at, dur_mins), '[)') WITH &&
) WHERE (status NOT IN ('cancelled', 'no_show'));
