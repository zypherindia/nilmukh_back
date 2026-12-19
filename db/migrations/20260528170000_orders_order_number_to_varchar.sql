-- migrate:up
-- Allow split order numbers like "101.1"
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_order_number_key;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_store_id_order_number_key;

ALTER TABLE public.orders
  ALTER COLUMN order_number DROP DEFAULT;

ALTER TABLE public.orders
  ALTER COLUMN order_number TYPE character varying(50)
  USING order_number::text;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_order_number_key UNIQUE (order_number);

-- migrate:down
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_order_number_key;

ALTER TABLE public.orders
  ALTER COLUMN order_number DROP DEFAULT;

ALTER TABLE public.orders
  ALTER COLUMN order_number TYPE integer
  USING (
    CASE
      WHEN regexp_replace(order_number::text, '[^0-9]', '', 'g') <> ''
        THEN regexp_replace(order_number::text, '[^0-9]', '', 'g')::integer
      ELSE NULL
    END
  );

ALTER TABLE public.orders
  ALTER COLUMN order_number SET NOT NULL;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_order_number_key UNIQUE (order_number);

