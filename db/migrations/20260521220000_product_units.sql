--migrate:up

CREATE TABLE product_units (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id uuid NOT NULL REFERENCES stores(id),
    name varchar(255) NOT NULL,
    qty numeric(12, 3) NOT NULL DEFAULT 1,
    description text,
    created_at timestamptz DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_product_units_store_id ON product_units (store_id);

--migrate:down
DROP INDEX IF EXISTS idx_product_units_store_id;
DROP TABLE IF EXISTS product_units;