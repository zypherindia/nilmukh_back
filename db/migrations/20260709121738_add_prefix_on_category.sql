-- migrate:up

ALTER TABLE product_categories
    ADD COLUMN IF NOT EXISTS prefix varchar(20);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_categories_store_prefix
    ON product_categories (store_id, lower(trim(prefix)))
    WHERE prefix IS NOT NULL AND trim(prefix) <> '';

-- migrate:down

DROP INDEX IF EXISTS uq_product_categories_store_prefix;

ALTER TABLE product_categories DROP COLUMN IF EXISTS prefix;
