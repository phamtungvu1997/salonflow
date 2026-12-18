-- Daily stamp claims, append-only ledger, iPad PIN, effective end, manage token.
-- Rollback: src/db/migrations/0018_stamp_claims_pin_down.sql

CREATE OR REPLACE FUNCTION berlin_date(ts timestamptz)
RETURNS date
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (ts AT TIME ZONE 'Europe/Berlin')::date
$$;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS pin_hash text,
  ADD COLUMN IF NOT EXISTS pin_failed_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pin_locked_until timestamptz;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_pin_failed_attempts_check;
ALTER TABLE users
  ADD CONSTRAINT users_pin_failed_attempts_check CHECK (pin_failed_attempts >= 0);

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS effective_end_at timestamptz,
  ADD COLUMN IF NOT EXISTS public_manage_token text;

CREATE UNIQUE INDEX IF NOT EXISTS appointments_public_manage_token_uidx
  ON appointments (public_manage_token)
  WHERE public_manage_token IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS appointments_salon_id_uidx
  ON appointments (salon_id, id);

DELETE FROM staff_salon_assignments a
USING staff_salon_assignments b
WHERE a.staff_id = b.staff_id
  AND a.salon_id = b.salon_id
  AND a.ctid > b.ctid;

CREATE UNIQUE INDEX IF NOT EXISTS staff_salon_assignments_pair_uidx
  ON staff_salon_assignments (staff_id, salon_id);

-- The day key lives on the claim row so the ledger never needs an UPDATE.
DROP INDEX IF EXISTS loyalty_ledger_net_stamp_per_day;

CREATE TABLE IF NOT EXISTS loyalty_daily_stamp_claims (
  salon_id text NOT NULL REFERENCES salons(id),
  customer_id text NOT NULL REFERENCES customers(id),
  berlin_visit_date date NOT NULL,
  appointment_id text NOT NULL REFERENCES appointments(id),
  ledger_id text NOT NULL REFERENCES loyalty_ledger(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (salon_id, customer_id, berlin_visit_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS loyalty_daily_stamp_claims_appointment_uidx
  ON loyalty_daily_stamp_claims (appointment_id);

CREATE OR REPLACE FUNCTION loyalty_ledger_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'loyalty_ledger is append-only' USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS loyalty_ledger_append_only ON loyalty_ledger;
CREATE TRIGGER loyalty_ledger_append_only
  BEFORE UPDATE OR DELETE ON loyalty_ledger
  FOR EACH ROW
  EXECUTE FUNCTION loyalty_ledger_append_only();
