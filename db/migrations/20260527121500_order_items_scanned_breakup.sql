-- migrate:up

ALTER TABLE order_items
ADD COLUMN IF NOT EXISTS scanned_breakup jsonb DEFAULT '[]'::jsonb NOT NULL;

-- migrate:down

ALTER TABLE order_items
DROP COLUMN IF EXISTS scanned_breakup;

