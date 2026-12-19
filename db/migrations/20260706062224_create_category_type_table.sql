-- migrate:up

CREATE TABLE IF NOT EXISTS category_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id uuid NOT NULL REFERENCES stores(id),
    name varchar(255) NOT NULL,
    description text,
    created_at timestamptz DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_category_types_store_lower_name
    ON category_types (store_id, lower(trim(name)));

CREATE INDEX IF NOT EXISTS idx_category_types_store_id
    ON category_types (store_id);

ALTER TABLE product_categories
    ADD COLUMN IF NOT EXISTS category_type_id uuid
    REFERENCES category_types(id);

CREATE INDEX IF NOT EXISTS idx_product_categories_category_type_id
    ON product_categories (category_type_id);

INSERT INTO category_types (store_id, name, description)
SELECT s.id, v.name, v.description
FROM stores s
CROSS JOIN (
    VALUES
        ('Men', 'Men collection'),
        ('Women', 'Women collection'),
        ('Kids', 'Kids collection')
) AS v(name, description)
WHERE NOT EXISTS (
    SELECT 1
    FROM category_types ct
    WHERE ct.store_id = s.id
      AND lower(trim(ct.name)) = lower(v.name)
);

UPDATE product_categories pc
SET category_type_id = ct.id
FROM category_types ct
WHERE pc.store_id = ct.store_id
  AND pc.parent_id IS NULL
  AND pc.product_type IS NOT NULL
  AND lower(trim(ct.name)) = pc.product_type::text
  AND pc.category_type_id IS NULL;

-- migrate:down

ALTER TABLE product_categories DROP COLUMN IF EXISTS category_type_id;
DROP INDEX IF EXISTS idx_product_categories_category_type_id;
DROP INDEX IF EXISTS idx_category_types_store_id;
DROP INDEX IF EXISTS uq_category_types_store_lower_name;
DROP TABLE IF EXISTS category_types;
