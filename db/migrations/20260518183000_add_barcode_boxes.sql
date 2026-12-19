-- migrate:up
ALTER TABLE barcodes
ADD COLUMN IF NOT EXISTS qty_per_box int DEFAULT 0,
ADD COLUMN IF NOT EXISTS boxes int DEFAULT 0;

-- migrate:down
ALTER TABLE barcodes
DROP COLUMN IF NOT EXISTS qty_per_box,
DROP COLUMN IF NOT EXISTS boxes;
