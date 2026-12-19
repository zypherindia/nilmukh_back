-- migrate:up
ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS is_ecommarce boolean NOT NULL DEFAULT false;

-- migrate:down
ALTER TABLE public.stores
  DROP COLUMN IF EXISTS is_ecommarce;
