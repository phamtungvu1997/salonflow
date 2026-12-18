-- Apple Wallet registrations and Google Wallet version tracking.
-- Rollback: src/db/migrations/0019_wallet_passes_down.sql

ALTER TABLE loyalty_cards
  ADD COLUMN IF NOT EXISTS apple_auth_token text,
  ADD COLUMN IF NOT EXISTS wallet_pass_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS google_wallet_synced_version integer;

CREATE SEQUENCE IF NOT EXISTS loyalty_wallet_pass_version_seq AS integer;

SELECT setval(
  'loyalty_wallet_pass_version_seq',
  GREATEST((SELECT COALESCE(MAX(wallet_pass_version), 1) FROM loyalty_cards), 1)
);

UPDATE loyalty_cards
SET apple_auth_token = md5(id || ':wallet-auth')
WHERE apple_auth_token IS NULL OR length(apple_auth_token) < 16;

ALTER TABLE loyalty_cards
  ALTER COLUMN apple_auth_token SET DEFAULT md5(random()::text || clock_timestamp()::text);

ALTER TABLE loyalty_cards
  ALTER COLUMN apple_auth_token SET NOT NULL;

ALTER TABLE loyalty_cards DROP CONSTRAINT IF EXISTS loyalty_cards_apple_auth_token_len;
ALTER TABLE loyalty_cards
  ADD CONSTRAINT loyalty_cards_apple_auth_token_len CHECK (length(apple_auth_token) >= 16);

CREATE TABLE IF NOT EXISTS apple_wallet_registrations (
  id text PRIMARY KEY,
  device_library_identifier text NOT NULL,
  push_token text NOT NULL,
  pass_type_identifier text NOT NULL,
  card_id text NOT NULL REFERENCES loyalty_cards(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (device_library_identifier, pass_type_identifier, card_id)
);

CREATE INDEX IF NOT EXISTS apple_wallet_registrations_device_idx
  ON apple_wallet_registrations (device_library_identifier, pass_type_identifier);
