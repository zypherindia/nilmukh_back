-- migrate:up
ALTER TABLE public.barcodes ADD COLUMN price_type character varying(50) DEFAULT 'wholes_seller';

-- migrate:down
ALTER TABLE public.barcodes DROP COLUMN price_type;
