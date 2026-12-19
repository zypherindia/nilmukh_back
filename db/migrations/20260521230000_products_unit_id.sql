--migrate:up
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS unit_id uuid REFERENCES product_units(id);

CREATE INDEX IF NOT EXISTS idx_products_unit_id ON products (unit_id);

--migrate:down
DROP INDEX IF EXISTS idx_products_unit_id;
ALTER TABLE products DROP COLUMN IF EXISTS unit_id;