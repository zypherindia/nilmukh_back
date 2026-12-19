--migrate:up

CREATE TABLE IF NOT EXISTS product_variants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id uuid NOT NULL REFERENCES stores(id),
    name varchar(255) NOT NULL,
    description text,
    created_at timestamptz DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_product_variants_store_id ON product_variants (store_id);

--migrate:down
DROP INDEX IF EXISTS idx_product_variants_store_id;
DROP TABLE IF EXISTS product_variants;

