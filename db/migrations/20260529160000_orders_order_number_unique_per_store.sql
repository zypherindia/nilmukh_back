-- migrate:up
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_order_number_key;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_store_id_order_number_key;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_store_id_order_number_key UNIQUE (store_id, order_number);

-- migrate:down
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_store_id_order_number_key;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_order_number_key UNIQUE (order_number);
