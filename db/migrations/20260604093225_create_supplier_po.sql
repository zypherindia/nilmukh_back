-- migrate:up
CREATE TABLE supplier_po (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores(id) ,
  supplier_id UUID NOT NULL REFERENCES parties(id) ,
  po_number VARCHAR(255) NOT NULL,
  date DATE NOT NULL,
  total_amount NUMERIC(15,2) DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE supplier_po_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id UUID NOT NULL REFERENCES supplier_po(id) ,
  product_id UUID NOT NULL REFERENCES products(id) ,
  quantity NUMERIC(15,2) DEFAULT 0,
  rate NUMERIC(15,2) DEFAULT 0,
  amount NUMERIC(15,2) DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- migrate:down
DROP TABLE IF EXISTS supplier_po_items;
DROP TABLE IF EXISTS supplier_po;
