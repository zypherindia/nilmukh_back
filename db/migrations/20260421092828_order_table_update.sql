-- migrate:up
ALTER TABLE orders
DROP CONSTRAINT IF EXISTS orders_order_number_key;

-- migrate:down

ALTER TABLE orders
ADD CONSTRAINT orders_order_number_key UNIQUE (order_number);