-- migrate:up

ALTER TABLE public.parties ADD COLUMN IF NOT EXISTS code VARCHAR(255);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uk_parties_code'
  ) THEN
    ALTER TABLE public.parties
    ADD CONSTRAINT uk_parties_code UNIQUE (code);
  END IF;
END
$$;

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS model VARCHAR(255);

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS variant VARCHAR(255);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uk_products_name_model_variant'
  ) THEN
    ALTER TABLE public.products
    ADD CONSTRAINT uk_products_name_model_variant UNIQUE (name, model, variant);
  END IF;
END
$$;

-- migrate:down

ALTER TABLE public.products
DROP CONSTRAINT IF EXISTS uk_products_name_model_variant;

ALTER TABLE public.products
DROP COLUMN IF EXISTS variant;

ALTER TABLE public.products
DROP COLUMN IF EXISTS model;

ALTER TABLE public.parties
DROP CONSTRAINT IF EXISTS uk_parties_code;

ALTER TABLE public.parties
DROP COLUMN IF EXISTS code;
