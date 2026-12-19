-- migrate:up
ALTER TABLE public.parties
    ADD COLUMN IF NOT EXISTS is_commission_party boolean NOT NULL DEFAULT false;

-- migrate:down
ALTER TABLE public.parties
    DROP COLUMN IF EXISTS is_commission_party;
