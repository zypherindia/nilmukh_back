-- migrate:up

-- add store_id column to products table
ALTER TABLE public.products
ADD COLUMN store_id uuid NOT NULL;

-- add foreign key constraint to products table
ALTER TABLE public.products
ADD CONSTRAINT fk_products_store_id FOREIGN KEY (store_id) REFERENCES public.stores(id);

-- add index to products table
CREATE INDEX idx_products_store_id ON public.products(store_id);

-- migrate:down
ALTER TABLE public.products
DROP CONSTRAINT fk_products_store_id;

ALTER TABLE public.products
DROP COLUMN store_id;

DROP INDEX idx_products_store_id;

