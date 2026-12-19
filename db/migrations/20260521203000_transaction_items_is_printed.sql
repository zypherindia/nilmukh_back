--migrate:up
ALTER TABLE transaction_items
  ADD COLUMN IF NOT EXISTS is_printed BOOLEAN NOT NULL DEFAULT false;

--migrate:down
ALTER TABLE transaction_items DROP COLUMN IF EXISTS is_printed;