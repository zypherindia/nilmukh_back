-- migrate:up

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS is_deleted boolean DEFAULT false NOT NULL;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS deleted_at timestamp with time zone DEFAULT NULL;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS deleted_by uuid DEFAULT NULL;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS verified_at timestamp with time zone DEFAULT NULL;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS verified_by uuid DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_transactions_deleted_by'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT fk_transactions_deleted_by
      FOREIGN KEY (deleted_by) REFERENCES public.users(id);
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_transactions_verified_by'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT fk_transactions_verified_by
      FOREIGN KEY (verified_by) REFERENCES public.users(id);
  END IF;
END
$$;

-- migrate:down

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS fk_transactions_verified_by;

ALTER TABLE public.transactions DROP COLUMN IF EXISTS verified_by;

ALTER TABLE public.transactions DROP COLUMN IF EXISTS verified_at;

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS fk_transactions_deleted_by;

ALTER TABLE public.transactions DROP COLUMN IF EXISTS deleted_by;

ALTER TABLE public.transactions DROP COLUMN IF EXISTS deleted_at;

ALTER TABLE public.transactions DROP COLUMN IF EXISTS is_deleted;
