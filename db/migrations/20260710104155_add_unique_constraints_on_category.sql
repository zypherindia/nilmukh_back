-- migrate:up

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_variants_store_lower_name ON product_variants (store_id, lower(trim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS uq_category_types_store_lower_name ON category_types (store_id, lower(trim(name)));

-- migrate:down

DROP INDEX IF EXISTS uq_product_variants_store_lower_name;
DROP INDEX IF EXISTS uq_category_types_store_lower_name;
