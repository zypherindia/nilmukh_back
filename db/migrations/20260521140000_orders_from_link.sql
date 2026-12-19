-- migrate:up
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_from_check;

ALTER TABLE public.orders
ADD COLUMN IF NOT EXISTS party_temp_link_id uuid REFERENCES public.party_temp_link(id);

ALTER TABLE public.orders
ADD CONSTRAINT orders_from_check CHECK (
  ("from")::text = ANY (ARRAY['mobile', 'web', 'link']::text[])
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_party_temp_link_id
ON public.orders (party_temp_link_id)
WHERE party_temp_link_id IS NOT NULL;

-- migrate:down
DROP INDEX IF EXISTS idx_orders_party_temp_link_id;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_from_check;
ALTER TABLE public.orders DROP COLUMN IF EXISTS party_temp_link_id;

ALTER TABLE public.orders
ADD CONSTRAINT orders_from_check CHECK (
  ("from")::text = ANY (ARRAY['mobile', 'web']::text[])
);
