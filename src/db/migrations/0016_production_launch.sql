-- Production launch: auth recovery, audit, import keys, buffers, conflicts, holds, outbox.

ALTER TYPE appointment_status ADD VALUE IF NOT EXISTS 'late_cancel';

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS synthetic boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS must_rotate_password boolean NOT NULL DEFAULT false;

ALTER TABLE salons
  ADD COLUMN IF NOT EXISTS public_booking_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS group_discount_percent integer NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS no_show_online_threshold integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS cancel_cutoff_hours integer NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS mask_customer_phone boolean NOT NULL DEFAULT true;

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS formula_color text,
  ADD COLUMN IF NOT EXISTS formula_notes text,
  ADD COLUMN IF NOT EXISTS preferred_staff_id text REFERENCES staff(id),
  ADD COLUMN IF NOT EXISTS no_show_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS late_cancel_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS online_booking_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS marketing_opt_in boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS legacy_salonized_id text,
  ADD COLUMN IF NOT EXISTS visit_count integer NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS customers_legacy_salonized_uidx
  ON customers (legacy_salonized_id)
  WHERE legacy_salonized_id IS NOT NULL;

ALTER TABLE salon_services
  ADD COLUMN IF NOT EXISTS buffer_after_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS online_bookable boolean NOT NULL DEFAULT true;

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS external_ref text,
  ADD COLUMN IF NOT EXISTS legacy_salonized_id text,
  ADD COLUMN IF NOT EXISTS walk_in boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS chain_id text;

CREATE UNIQUE INDEX IF NOT EXISTS appointments_source_external_ref_uidx
  ON appointments (source, external_ref)
  WHERE external_ref IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS appointments_legacy_salonized_uidx
  ON appointments (legacy_salonized_id)
  WHERE legacy_salonized_id IS NOT NULL;

ALTER TABLE appointment_services
  ADD COLUMN IF NOT EXISTS buffer_after_minutes integer NOT NULL DEFAULT 0;

ALTER TABLE waiting_list_entries
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS time_window text NOT NULL DEFAULT 'Flexibel';

CREATE TABLE IF NOT EXISTS auth_tokens (
  id text PRIMARY KEY,
  user_id text REFERENCES users(id),
  email text,
  purpose text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  salon_id text REFERENCES salons(id),
  role text,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id text PRIMARY KEY,
  actor_user_id text,
  salon_id text,
  entity_type text NOT NULL,
  entity_id text,
  action text NOT NULL,
  summary text NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_salon_created_idx
  ON audit_logs (salon_id, created_at DESC);

CREATE TABLE IF NOT EXISTS booking_conflicts (
  id text PRIMARY KEY,
  salon_id text NOT NULL REFERENCES salons(id),
  source text NOT NULL,
  external_ref text,
  status text NOT NULL DEFAULT 'OPEN',
  payload text NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS booking_conflicts_open_ref_uidx
  ON booking_conflicts (source, external_ref)
  WHERE status = 'OPEN' AND external_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS appointment_holds (
  id text PRIMARY KEY,
  salon_id text NOT NULL REFERENCES salons(id),
  staff_id text NOT NULL REFERENCES staff(id),
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  waitlist_entry_id text,
  token_hash text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointment_holds_valid_range CHECK (end_at > start_at)
);

CREATE TABLE IF NOT EXISTS notification_outbox (
  id text PRIMARY KEY,
  salon_id text REFERENCES salons(id),
  channel text NOT NULL,
  template_key text NOT NULL,
  recipient text,
  payload text NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'simulated',
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE TABLE IF NOT EXISTS service_addons (
  id text PRIMARY KEY,
  salon_id text NOT NULL REFERENCES salons(id),
  name text NOT NULL,
  extra_minutes integer NOT NULL,
  extra_price_cents integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);
