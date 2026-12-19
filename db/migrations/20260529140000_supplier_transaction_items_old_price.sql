-- migrate:up
ALTER TABLE public.supplier_transaction_items
ADD COLUMN IF NOT EXISTS old_price numeric;

-- migrate:down
ALTER TABLE public.supplier_transaction_items DROP COLUMN IF EXISTS old_price;
