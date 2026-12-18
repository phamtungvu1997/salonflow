DROP TABLE IF EXISTS apple_wallet_registrations;

ALTER TABLE loyalty_cards DROP CONSTRAINT IF EXISTS loyalty_cards_apple_auth_token_len;

ALTER TABLE loyalty_cards
  ALTER COLUMN apple_auth_token DROP DEFAULT;

ALTER TABLE loyalty_cards
  DROP COLUMN IF EXISTS apple_auth_token,
  DROP COLUMN IF EXISTS wallet_pass_version,
  DROP COLUMN IF EXISTS google_wallet_synced_version;

DROP SEQUENCE IF EXISTS loyalty_wallet_pass_version_seq;
