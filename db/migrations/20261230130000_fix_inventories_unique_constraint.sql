-- migrate:up

-- Remove exact/duplicate (store_id, product_id) rows while keeping the latest/first row
DELETE FROM public.inventories a
USING (
  SELECT ctid
  FROM (
    SELECT
      ctid,
      ROW_NUMBER() OVER (
        PARTITION BY store_id, product_id
        ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST, ctid ASC
      ) AS rn
    FROM public.inventories
  ) ranked
  WHERE rn > 1
) dupes
WHERE a.ctid = dupes.ctid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.inventories'::regclass
      AND contype = 'p'
  ) THEN
    ALTER TABLE public.inventories
      ADD CONSTRAINT pk_inventories PRIMARY KEY (store_id, product_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.inventories'::regclass
      AND conname = 'uk_inventories_store_id_product_id'
  ) THEN
    ALTER TABLE public.inventories
      ADD CONSTRAINT uk_inventories_store_id_product_id UNIQUE (store_id, product_id);
  END IF;
END $$;

-- migrate:down

ALTER TABLE public.inventories
  DROP CONSTRAINT IF EXISTS uk_inventories_store_id_product_id,
  DROP CONSTRAINT IF EXISTS pk_inventories;
