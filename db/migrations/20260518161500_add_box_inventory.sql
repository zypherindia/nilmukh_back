-- migrate:up
ALTER TABLE inventory_transactions
ADD COLUMN IF NOT EXISTS qty_per_box int DEFAULT 0,
ADD COLUMN IF NOT EXISTS boxes int DEFAULT 0;

-- migrate:down
ALTER TABLE inventory_transactions
DROP COLUMN IF EXISTS qty_per_box,
DROP COLUMN IF EXISTS boxes;
