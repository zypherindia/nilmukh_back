-- migrate:up
-- add UNIQUE constraint for the name column
ALTER TABLE public.products
    DROP CONSTRAINT IF EXISTS uk_products_code;

ALTER TABLE public.products
    DROP CONSTRAINT IF EXISTS products_code_key;

ALTER TABLE public.products
    DROP COLUMN IF EXISTS code;

WITH duplicate_names AS (
    SELECT
        id,
        name,
        ROW_NUMBER() OVER (PARTITION BY name ORDER BY created_at, id) AS rn
    FROM public.products
)
UPDATE public.products p
SET name = LEFT(p.name, 240) || ' (' || duplicate_names.rn || ')'
FROM duplicate_names
WHERE p.id = duplicate_names.id
  AND duplicate_names.rn > 1;

ALTER TABLE public.products
    ADD CONSTRAINT uk_products_name UNIQUE (name);

-- migrate:down
ALTER TABLE public.products
    DROP CONSTRAINT IF EXISTS uk_products_name;

ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS code character varying(50);

ALTER TABLE public.products
    ADD CONSTRAINT uk_products_code UNIQUE (code);
