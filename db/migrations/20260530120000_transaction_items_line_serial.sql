-- migrate:up
ALTER TABLE public.transaction_items
ADD COLUMN IF NOT EXISTS line_serial integer;

-- migrate:down
ALTER TABLE public.transaction_items DROP COLUMN IF EXISTS line_serial;
