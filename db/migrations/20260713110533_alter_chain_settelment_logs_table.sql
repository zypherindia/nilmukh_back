-- migrate:up

ALTER TABLE public.chain_settlement_legs
    ADD COLUMN amount_multiplier numeric(10, 4) NOT NULL DEFAULT 1;

-- migrate:down

ALTER TABLE public.chain_settlement_legs
    DROP COLUMN IF EXISTS amount_multiplier;
