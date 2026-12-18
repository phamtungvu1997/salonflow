-- Visit stamps, chair capacity, technician duration, Bundesland holidays.
-- Rollback: src/db/migrations/0017_loyalty_capacity_down.sql
--
-- Net stamp rule: loyalty_ledger stays append-only except one flag.
-- STAMP_EARNED stores open_day_key while it is the net stamp for that
-- Berlin calendar day. Reversal sets open_day_key to NULL and appends
-- STAMP_REVERSED, so the partial unique index allows the day to be earned again.

DROP TABLE IF EXISTS loyalty_ledger CASCADE;
DROP TABLE IF EXISTS loyalty_rewards CASCADE;
DROP TABLE IF EXISTS loyalty_cards CASCADE;
DROP TABLE IF EXISTS salon_loyalty_configs CASCADE;

CREATE TABLE salon_loyalty_configs (
  salon_id text PRIMARY KEY REFERENCES salons(id),
  enabled boolean NOT NULL DEFAULT true,
  stamps_required integer NOT NULL DEFAULT 5 CHECK (stamps_required > 0),
  reward_amount_cents integer NOT NULL DEFAULT 500 CHECK (reward_amount_cents > 0),
  earn_stamp_on_redemption_visit boolean NOT NULL DEFAULT false,
  eligible_sources text[] NOT NULL DEFAULT ARRAY['reception', 'online', 'walk-in']
);

INSERT INTO salon_loyalty_configs (salon_id)
SELECT id FROM salons
ON CONFLICT (salon_id) DO NOTHING;

CREATE TABLE loyalty_cards (
  id text PRIMARY KEY,
  salon_id text NOT NULL REFERENCES salons(id),
  customer_id text NOT NULL REFERENCES customers(id),
  stamps_required integer NOT NULL DEFAULT 5 CHECK (stamps_required > 0),
  current_stamps integer NOT NULL DEFAULT 0,
  lifetime_completed_visits integer NOT NULL DEFAULT 0 CHECK (lifetime_completed_visits >= 0),
  paper_migration_applied_at timestamptz,
  public_pass_token text NOT NULL UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT loyalty_cards_stamps_range CHECK (current_stamps >= 0 AND current_stamps < stamps_required),
  UNIQUE (salon_id, customer_id)
);

CREATE TABLE loyalty_rewards (
  id text PRIMARY KEY,
  salon_id text NOT NULL REFERENCES salons(id),
  customer_id text NOT NULL REFERENCES customers(id),
  card_id text NOT NULL REFERENCES loyalty_cards(id),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  status text NOT NULL CHECK (status IN ('AVAILABLE', 'ATTACHED_TO_BOOKING', 'REDEEMED', 'VOIDED')),
  attached_appointment_id text REFERENCES appointments(id),
  redeemed_appointment_id text REFERENCES appointments(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  redeemed_at timestamptz
);

CREATE INDEX loyalty_rewards_open_idx
  ON loyalty_rewards (salon_id, customer_id, status, created_at);

CREATE UNIQUE INDEX loyalty_rewards_one_attachment
  ON loyalty_rewards (attached_appointment_id)
  WHERE status = 'ATTACHED_TO_BOOKING' AND attached_appointment_id IS NOT NULL;

CREATE TABLE loyalty_ledger (
  id text PRIMARY KEY,
  salon_id text NOT NULL REFERENCES salons(id),
  customer_id text NOT NULL REFERENCES customers(id),
  card_id text NOT NULL REFERENCES loyalty_cards(id),
  appointment_id text REFERENCES appointments(id),
  reward_id text REFERENCES loyalty_rewards(id),
  event_type text NOT NULL CHECK (event_type IN (
    'STAMP_EARNED',
    'STAMP_REVERSED',
    'PAPER_CARD_MIGRATION',
    'REWARD_UNLOCKED',
    'REWARD_ATTACHED',
    'REWARD_DETACHED',
    'REWARD_REDEEMED',
    'OWNER_ADJUSTMENT'
  )),
  delta_stamps integer NOT NULL DEFAULT 0,
  berlin_visit_date date,
  actor_user_id text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  open_day_key text
);

-- At most one unreversed STAMP_EARNED per salon, customer, and Berlin day.
CREATE UNIQUE INDEX loyalty_ledger_net_stamp_per_day
  ON loyalty_ledger (salon_id, customer_id, berlin_visit_date)
  WHERE event_type = 'STAMP_EARNED' AND open_day_key IS NOT NULL;

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS technician_preference text NOT NULL DEFAULT 'any',
  ADD COLUMN IF NOT EXISTS loyalty_settled_at timestamptz;

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_technician_preference_check;
ALTER TABLE appointments
  ADD CONSTRAINT appointments_technician_preference_check
  CHECK (technician_preference IN ('requested', 'any'));

ALTER TABLE salon_services
  ADD COLUMN IF NOT EXISTS required_resource_type text;

ALTER TABLE resources
  ADD COLUMN IF NOT EXISTS capacity integer NOT NULL DEFAULT 1;

ALTER TABLE resources DROP CONSTRAINT IF EXISTS resources_capacity_check;
ALTER TABLE resources
  ADD CONSTRAINT resources_capacity_check CHECK (capacity >= 1);

ALTER TABLE resource_allocations
  ADD COLUMN IF NOT EXISTS capacity_slot integer NOT NULL DEFAULT 0;

ALTER TABLE resource_allocations DROP CONSTRAINT IF EXISTS resource_allocations_no_overlap;
ALTER TABLE resource_allocations
  ADD CONSTRAINT resource_allocations_no_overlap
  EXCLUDE USING gist (
    resource_id WITH =,
    capacity_slot WITH =,
    period WITH &&
  ) WHERE (active);

CREATE OR REPLACE FUNCTION resource_allocations_capacity_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  cap integer;
BEGIN
  IF NEW.active IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  SELECT capacity INTO cap FROM resources WHERE id = NEW.resource_id;
  IF cap IS NULL THEN
    RAISE EXCEPTION 'resource % missing', NEW.resource_id USING ERRCODE = '23503';
  END IF;
  IF NEW.capacity_slot < 0 OR NEW.capacity_slot >= cap THEN
    RAISE EXCEPTION 'capacity_slot % is outside capacity %', NEW.capacity_slot, cap
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS resource_allocations_capacity_guard ON resource_allocations;
CREATE TRIGGER resource_allocations_capacity_guard
  BEFORE INSERT OR UPDATE ON resource_allocations
  FOR EACH ROW
  EXECUTE FUNCTION resource_allocations_capacity_guard();

CREATE TABLE IF NOT EXISTS technician_service_overrides (
  staff_id text NOT NULL REFERENCES staff(id),
  service_id text NOT NULL REFERENCES services(id),
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  PRIMARY KEY (staff_id, service_id)
);

ALTER TABLE salons ADD COLUMN IF NOT EXISTS holiday_region text;
UPDATE salons SET holiday_region = 'DE-HH' WHERE holiday_region IS NULL;
UPDATE salons SET holiday_region = 'DE-SH' WHERE id = 'salon_heide';
ALTER TABLE salons ALTER COLUMN holiday_region SET DEFAULT 'DE-HH';
ALTER TABLE salons ALTER COLUMN holiday_region SET NOT NULL;
ALTER TABLE salons DROP CONSTRAINT IF EXISTS salons_holiday_region_check;
ALTER TABLE salons
  ADD CONSTRAINT salons_holiday_region_check
  CHECK (holiday_region IN ('DE-HH', 'DE-SH'));

INSERT INTO resources (id, resource_type, salon_id, active, capacity, name)
SELECT 'res_pedi_' || id, 'pedi_chair', id, true, 2, 'Pedikürestuhl'
FROM salons
ON CONFLICT (id) DO UPDATE
  SET capacity = EXCLUDED.capacity,
      resource_type = EXCLUDED.resource_type,
      active = true,
      name = EXCLUDED.name;

UPDATE salon_services ss
SET required_resource_type = 'pedi_chair'
FROM services s
WHERE s.id = ss.service_id
  AND s.name ILIKE '%pedik%';

-- open_day_key may be cleared when a stamp is reversed. Every other column stays fixed.
CREATE OR REPLACE FUNCTION prevent_loyalty_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id = OLD.id
      AND NEW.salon_id IS NOT DISTINCT FROM OLD.salon_id
      AND NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id
      AND NEW.card_id IS NOT DISTINCT FROM OLD.card_id
      AND NEW.appointment_id IS NOT DISTINCT FROM OLD.appointment_id
      AND NEW.reward_id IS NOT DISTINCT FROM OLD.reward_id
      AND NEW.event_type IS NOT DISTINCT FROM OLD.event_type
      AND NEW.delta_stamps IS NOT DISTINCT FROM OLD.delta_stamps
      AND NEW.berlin_visit_date IS NOT DISTINCT FROM OLD.berlin_visit_date
      AND NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id
      AND NEW.note IS NOT DISTINCT FROM OLD.note
      AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
    THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'loyalty_ledger is append-only' USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS loyalty_ledger_immutable ON loyalty_ledger;
CREATE TRIGGER loyalty_ledger_immutable
  BEFORE UPDATE OR DELETE ON loyalty_ledger
  FOR EACH ROW
  EXECUTE FUNCTION prevent_loyalty_ledger_mutation();
