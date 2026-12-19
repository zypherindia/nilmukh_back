-- migrate:up
ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS primary_account_id uuid;

ALTER TABLE public.stores
  ADD CONSTRAINT fk_stores_primary_account_id
  FOREIGN KEY (primary_account_id) REFERENCES public.accounts(id);

CREATE INDEX IF NOT EXISTS idx_stores_primary_account_id
  ON public.stores (primary_account_id);

-- migrate:down
DROP INDEX IF EXISTS idx_stores_primary_account_id;

ALTER TABLE public.stores
  DROP CONSTRAINT IF EXISTS fk_stores_primary_account_id;

ALTER TABLE public.stores
  DROP COLUMN IF EXISTS primary_account_id;
