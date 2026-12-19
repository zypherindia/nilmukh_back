-- migrate:up
-- add store_id column to product_categories table
ALTER TABLE public.product_categories
    ADD COLUMN store_id uuid;

UPDATE public.product_categories
SET store_id = (
    SELECT id
    FROM public.stores
    ORDER BY created_at, id
    LIMIT 1
)
WHERE store_id IS NULL;

ALTER TABLE public.product_categories
    ALTER COLUMN store_id SET NOT NULL;

-- add foreign key constraint to product_categories table
ALTER TABLE public.product_categories
    ADD CONSTRAINT fk_product_categories_store_id FOREIGN KEY (store_id) REFERENCES public.stores(id);

-- migrate:down

ALTER TABLE public.product_categories
    DROP CONSTRAINT fk_product_categories_store_id;

ALTER TABLE public.product_categories
    DROP COLUMN store_id;

