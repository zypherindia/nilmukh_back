-- migrate:up
ALTER TABLE inventories
  ADD COLUMN IF NOT EXISTS stock_boxes numeric(12,2) DEFAULT 0 NOT NULL;

-- stock_boxes: store total boxes (from legacy stock column).
UPDATE inventories
SET stock_boxes = COALESCE(stock, 0)
WHERE COALESCE(stock_boxes, 0) = 0;

-- stock: store total qty (units) = stock_boxes × qty_per_box.
-- qty_per_box: latest manual inventory_transactions row per store+product, else latest bill line box_quantity.
UPDATE inventories i
SET stock = COALESCE(i.stock_boxes, 0) * COALESCE(
  (
    SELECT NULLIF(it.qty_per_box, 0)::numeric
    FROM inventory_transactions it
    WHERE it.store_id = i.store_id
      AND it.product_id = i.product_id
      AND COALESCE(it.qty_per_box, 0) > 0
    ORDER BY it.created_at DESC
    LIMIT 1
  ),
  (
    SELECT NULLIF(ti.box_quantity, 0)::numeric
    FROM transaction_items ti
    INNER JOIN transactions t ON t.id = ti.transaction_id
    WHERE t.store_id = i.store_id
      AND ti.product_id = i.product_id
      AND COALESCE(ti.box_quantity, 0) > 0
    ORDER BY t.date DESC, ti.id DESC
    LIMIT 1
  ),
  1::numeric
);

-- migrate:down
UPDATE inventories
SET stock = COALESCE(stock_boxes, 0);

ALTER TABLE inventories
  DROP COLUMN IF EXISTS stock_boxes;
