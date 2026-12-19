-- migrate:up
ALTER TABLE public.product_categories
    ADD COLUMN parent_id uuid;

-- add foreign key constraint to product_categories table
ALTER TABLE public.product_categories
    ADD CONSTRAINT fk_product_categories_parent_id FOREIGN KEY (parent_id) REFERENCES public.product_categories(id);

-- add index to product_categories table
CREATE INDEX idx_product_categories_parent_id ON public.product_categories(parent_id);

-- migrate:down

ALTER TABLE public.product_categories
    DROP CONSTRAINT fk_product_categories_parent_id;

ALTER TABLE public.product_categories
    DROP COLUMN parent_id;

DROP INDEX idx_product_categories_parent_id;
