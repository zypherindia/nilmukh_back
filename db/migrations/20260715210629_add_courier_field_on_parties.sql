-- migrate:up
ALTER TABLE public.parties
  ADD COLUMN IF NOT EXISTS courier jsonb DEFAULT '{}'::jsonb NOT NULL;

-- migrate:down
ALTER TABLE public.parties
  DROP COLUMN IF EXISTS courier;
