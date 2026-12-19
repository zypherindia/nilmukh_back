-- migrate:up
ALTER TABLE public.product_categories
    ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_product_categories_store_active
    ON public.product_categories (store_id, is_active)
    WHERE is_active = true;

INSERT INTO public.permissions (name) VALUES
    ('category.status.update')
ON CONFLICT (name) DO NOTHING;

UPDATE public.user_store_wise_role_permission uwr
SET permissions = sub.new_perms,
    updated_at = NOW()
FROM (
    SELECT
        uwr2.id,
        (
            SELECT array_agg(DISTINCT x ORDER BY x)
            FROM unnest(
                uwr2.permissions
                || CASE
                    WHEN 'category.update' = ANY(uwr2.permissions)
                    THEN ARRAY['category.status.update']::text[]
                    ELSE ARRAY[]::text[]
                END
            ) AS x
        ) AS new_perms
    FROM public.user_store_wise_role_permission uwr2
    WHERE 'category.update' = ANY(uwr2.permissions)
) sub
WHERE uwr.id = sub.id
  AND uwr.permissions IS DISTINCT FROM sub.new_perms;

-- migrate:down
UPDATE public.user_store_wise_role_permission
SET permissions = array_remove(permissions, 'category.status.update'),
    updated_at = NOW()
WHERE 'category.status.update' = ANY(permissions);

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.name = 'category.status.update';

DELETE FROM public.permissions
WHERE name = 'category.status.update';

DROP INDEX IF EXISTS idx_product_categories_store_active;

ALTER TABLE public.product_categories
    DROP COLUMN IF EXISTS is_active;
