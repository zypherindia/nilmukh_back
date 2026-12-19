-- migrate:up

ALTER TABLE public.party_temp_link
ADD COLUMN quantity integer DEFAULT 0;

ALTER TABLE public.party_temp_link
ADD COLUMN store_id uuid NOT NULL;

ALTER TABLE public.party_temp_link
ADD CONSTRAINT fk_party_temp_link_store_id
FOREIGN KEY (store_id) REFERENCES public.stores(id);

-- migrate:down

ALTER TABLE public.party_temp_link
DROP COLUMN quantity;

ALTER TABLE public.party_temp_link
DROP CONSTRAINT IF EXISTS fk_party_temp_link_store_id;

ALTER TABLE public.party_temp_link
DROP COLUMN store_id;