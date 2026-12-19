-- migrate:up

CREATE TABLE stock_count_item_variants (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  stock_count_item_id uuid NOT NULL,
  product_id uuid NOT NULL,
  qty_per_box numeric(12, 2) NOT NULL DEFAULT 0,
  expected_boxes numeric(12, 2) NOT NULL DEFAULT 0,
  scanned_boxes numeric(12, 2),
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT pk_stock_count_item_variants PRIMARY KEY (id),
  CONSTRAINT fk_sciv_stock_count_item FOREIGN KEY (stock_count_item_id)
    REFERENCES stock_count_items (id) ON DELETE CASCADE,
  CONSTRAINT fk_sciv_product FOREIGN KEY (product_id)
    REFERENCES products (id),
  CONSTRAINT uq_sciv_item_upp UNIQUE (stock_count_item_id, qty_per_box)
);

CREATE INDEX idx_sciv_stock_count_item ON stock_count_item_variants (stock_count_item_id);
CREATE INDEX idx_sciv_product ON stock_count_item_variants (product_id);

-- migrate:down

DROP TABLE IF EXISTS stock_count_item_variants;
