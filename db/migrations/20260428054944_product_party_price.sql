-- migrate:up
CREATE TABLE public.product_party_price (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    party_id uuid NOT NULL,
    price numeric(12,2) NOT NULL,
    meta jsonb,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE public.product_party_price
    ADD CONSTRAINT product_party_price_pkey PRIMARY KEY (id);

ALTER TABLE public.product_party_price
    ADD CONSTRAINT product_party_price_product_id_fkey
        FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;

ALTER TABLE public.product_party_price
    ADD CONSTRAINT product_party_price_party_id_fkey
        FOREIGN KEY (party_id) REFERENCES public.parties(id) ON DELETE CASCADE;

ALTER TABLE public.product_party_price
    ADD CONSTRAINT product_party_price_product_id_party_id_key UNIQUE (product_id, party_id);


-- migrate:down
DROP TABLE IF EXISTS public.product_party_price;

