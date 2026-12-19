-- migrate:up
ALTER TABLE product_categories DROP CONSTRAINT IF EXISTS uk_product_categories_name;

-- migrate:down
ALTER TABLE product_categories ADD CONSTRAINT uk_product_categories_name UNIQUE (name);
