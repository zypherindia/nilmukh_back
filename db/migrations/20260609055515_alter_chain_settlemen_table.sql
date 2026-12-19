-- migrate:up
ALTER TABLE public.chain_settlements
  ADD COLUMN IF NOT EXISTS photo_url text;

-- migrate:down
ALTER TABLE public.chain_settlements
  DROP COLUMN IF EXISTS photo_url;
