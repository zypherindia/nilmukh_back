-- migrate:up

ALTER TABLE orders ADD COLUMN merged_into_order_id uuid REFERENCES orders(id);

CREATE INDEX idx_orders_merged_into_order_id ON orders(merged_into_order_id);

ALTER TABLE orders DROP CONSTRAINT orders_status_check;

ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (
  (status)::text = ANY (ARRAY[
    'accept', 'reject', 'processing', 'out_for_delivery', 'delivered', 'cancelled', 'merged'
  ]::text[])
);

-- migrate:down

ALTER TABLE orders DROP CONSTRAINT orders_status_check;

ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (
  (status)::text = ANY (ARRAY[
    'accept', 'reject', 'processing', 'out_for_delivery', 'delivered', 'cancelled'
  ]::text[])
);

DROP INDEX IF EXISTS idx_orders_merged_into_order_id;

ALTER TABLE orders DROP COLUMN IF EXISTS merged_into_order_id;
