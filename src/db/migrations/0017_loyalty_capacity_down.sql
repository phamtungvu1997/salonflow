-- Reverse 0017. If two active allocations already share a resource, restoring
-- the single-slot exclusion fails until those rows are no longer active.
-- This rollback does not write appointment or allocation rows.

DROP TRIGGER IF EXISTS loyalty_ledger_immutable ON loyalty_ledger;
DROP FUNCTION IF EXISTS prevent_loyalty_ledger_mutation();

DROP TRIGGER IF EXISTS resource_allocations_capacity_guard ON resource_allocations;
DROP FUNCTION IF EXISTS resource_allocations_capacity_guard();

ALTER TABLE resource_allocations DROP CONSTRAINT IF EXISTS resource_allocations_no_overlap;
ALTER TABLE resource_allocations DROP COLUMN IF EXISTS capacity_slot;
ALTER TABLE resource_allocations
  ADD CONSTRAINT resource_allocations_no_overlap
  EXCLUDE USING gist (
    resource_id WITH =,
    period WITH &&
  ) WHERE (active);

ALTER TABLE resources DROP CONSTRAINT IF EXISTS resources_capacity_check;
ALTER TABLE resources DROP COLUMN IF EXISTS capacity;

ALTER TABLE salon_services DROP COLUMN IF EXISTS required_resource_type;
DROP TABLE IF EXISTS technician_service_overrides;

ALTER TABLE salons DROP CONSTRAINT IF EXISTS salons_holiday_region_check;
ALTER TABLE salons DROP COLUMN IF EXISTS holiday_region;

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_technician_preference_check;
ALTER TABLE appointments DROP COLUMN IF EXISTS loyalty_settled_at;
ALTER TABLE appointments DROP COLUMN IF EXISTS technician_preference;

DROP TABLE IF EXISTS loyalty_ledger;
DROP TABLE IF EXISTS loyalty_rewards;
DROP TABLE IF EXISTS loyalty_cards;
DROP TABLE IF EXISTS salon_loyalty_configs;

DELETE FROM resources WHERE id LIKE 'res_pedi_%' AND resource_type = 'pedi_chair';
