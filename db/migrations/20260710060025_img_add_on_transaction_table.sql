-- migrate:up
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS img_url text;

-- migrate:down
ALTER TABLE transactions
  DROP COLUMN IF EXISTS img_url;
