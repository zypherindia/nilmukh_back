-- migrate:up

ALTER TABLE order_items
ADD COLUMN IF NOT EXISTS scanned_box numeric(12, 2) DEFAULT 0 NOT NULL;

-- migrate:down

ALTER TABLE order_items
DROP COLUMN IF EXISTS scanned_box;
