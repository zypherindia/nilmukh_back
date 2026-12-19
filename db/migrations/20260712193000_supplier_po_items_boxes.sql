-- migrate:up
ALTER TABLE supplier_po_items
  ADD COLUMN IF NOT EXISTS boxes NUMERIC(15,2),
  ADD COLUMN IF NOT EXISTS qty_per_box NUMERIC(15,2);

-- migrate:down
ALTER TABLE supplier_po_items
  DROP COLUMN IF EXISTS boxes,
  DROP COLUMN IF EXISTS qty_per_box;
