--migrate:up
ALTER TABLE product_store_details
  ADD COLUMN IF NOT EXISTS currency_rate numeric(12, 4) NOT NULL DEFAULT 1;

--migrate:down
ALTER TABLE product_store_details
  DROP COLUMN IF EXISTS currency_rate;