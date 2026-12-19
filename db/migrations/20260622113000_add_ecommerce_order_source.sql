-- migrate:up
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_from_check;

ALTER TABLE public.orders
ADD CONSTRAINT orders_from_check CHECK (
  ("from")::text = ANY (ARRAY['mobile', 'web', 'link', 'ecommerce']::text[])
);

-- migrate:down
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_from_check;

ALTER TABLE public.orders
ADD CONSTRAINT orders_from_check CHECK (
  ("from")::text = ANY (ARRAY['mobile', 'web', 'link']::text[])
);
