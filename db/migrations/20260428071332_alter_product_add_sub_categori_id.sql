-- migrate:up

-- add sub_category_id column to products table
ALTER TABLE public.products
    ADD COLUMN sub_category_id uuid;

-- add foreign key constraint to products table
ALTER TABLE public.products
    ADD CONSTRAINT fk_products_sub_category_id FOREIGN KEY (sub_category_id) REFERENCES public.product_categories(id);

-- migrate:down

ALTER TABLE public.products
    DROP CONSTRAINT fk_products_sub_category_id;

ALTER TABLE public.products
    DROP COLUMN sub_category_id;
