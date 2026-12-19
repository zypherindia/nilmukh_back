-- migrate:up
ALTER TABLE public.transaction_items
ADD COLUMN verified_boxes integer DEFAULT 0;

-- migrate:down
ALTER TABLE public.transaction_items
DROP COLUMN verified_boxes;