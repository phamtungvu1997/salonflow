CREATE TABLE IF NOT EXISTS booking_groups (
  id text PRIMARY KEY,
  salon_id text NOT NULL REFERENCES salons (id),
  created_by text REFERENCES users (id),
  guest_count integer NOT NULL,
  discount_percent integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS booking_group_id text REFERENCES booking_groups (id);

CREATE INDEX IF NOT EXISTS appointments_booking_group_id_idx
  ON appointments (booking_group_id)
  WHERE booking_group_id IS NOT NULL;
