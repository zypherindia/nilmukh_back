-- migrate:up
ALTER TABLE stock_count_items
ADD COLUMN expected_boxes numeric(12,2) DEFAULT 0 NOT NULL,
ADD COLUMN actual_boxes numeric(12,2) DEFAULT NULL;

-- migrate:down
ALTER TABLE stock_count_items
DROP COLUMN expected_boxes,
DROP COLUMN actual_boxes;
