-- migrate:up

ALTER TABLE order_items
ADD COLUMN scanned_quantity numeric(12,2) DEFAULT 0 NOT NULL;

-- migrate:down

ALTER TABLE order_items
DROP COLUMN IF EXISTS scanned_quantity;

