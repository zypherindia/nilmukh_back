-- migrate:up

ALTER TABLE public.transaction_items
    ADD COLUMN IF NOT EXISTS amount_multiplier numeric(10, 4) NOT NULL DEFAULT 1;

-- migrate:down

ALTER TABLE public.transaction_items
    DROP COLUMN IF EXISTS amount_multiplier;
