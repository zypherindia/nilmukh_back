-- migrate:up
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS wholes_saller_price numeric(12,2),
    ADD COLUMN IF NOT EXISTS retailer_price numeric(12,2),
    ADD COLUMN IF NOT EXISTS resailer_price numeric(12,2);

UPDATE public.products
SET
    wholes_saller_price = price,
    retailer_price = price,
    resailer_price = price
WHERE
    wholes_saller_price IS NULL
    OR retailer_price IS NULL
    OR resailer_price IS NULL;

ALTER TABLE public.products
    ALTER COLUMN wholes_saller_price SET NOT NULL,
    ALTER COLUMN retailer_price SET NOT NULL,
    ALTER COLUMN resailer_price SET NOT NULL;


-- migrate:down
ALTER TABLE public.products
    DROP COLUMN IF EXISTS wholes_saller_price,
    DROP COLUMN IF EXISTS retailer_price,
    DROP COLUMN IF EXISTS resailer_price;

