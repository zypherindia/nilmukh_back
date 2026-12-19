-- migrate:up
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS qty numeric(12, 3);

ALTER TABLE product_store_details
  ADD COLUMN IF NOT EXISTS show_on_web boolean NOT NULL DEFAULT false;

-- migrate:down
ALTER TABLE products
  DROP COLUMN IF EXISTS qty;

ALTER TABLE product_store_details
  DROP COLUMN IF EXISTS show_on_web;
