DROP INDEX IF EXISTS appointments_booking_group_id_idx;
ALTER TABLE appointments DROP COLUMN IF EXISTS booking_group_id;
DROP TABLE IF EXISTS booking_groups;
