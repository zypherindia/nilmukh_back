-- migrate:up
INSERT INTO public.permissions (name) VALUES
    ('product_variant.read'),
    ('product_variant.create'),
    ('product_variant.update'),
    ('product_variant.delete')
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
                || CASE WHEN 'product.read' = ANY(uwr2.permissions) THEN ARRAY['product_variant.read']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'product.create' = ANY(uwr2.permissions) THEN ARRAY['product_variant.create']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'product.update' = ANY(uwr2.permissions) THEN ARRAY['product_variant.update']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'product.delete' = ANY(uwr2.permissions) THEN ARRAY['product_variant.delete']::text[] ELSE ARRAY[]::text[] END
            ) AS x
        ) AS new_perms
    FROM public.user_store_wise_role_permission uwr2
    WHERE uwr2.permissions && ARRAY['product.read', 'product.create', 'product.update', 'product.delete']::text[]
) sub
WHERE uwr.id = sub.id
  AND uwr.permissions IS DISTINCT FROM sub.new_perms;

-- migrate:down
UPDATE public.user_store_wise_role_permission
SET permissions = array_remove(
        array_remove(
            array_remove(array_remove(permissions, 'product_variant.read'), 'product_variant.create'),
            'product_variant.update'
        ),
        'product_variant.delete'
    ),
    updated_at = NOW()
WHERE permissions && ARRAY['product_variant.read', 'product_variant.create', 'product_variant.update', 'product_variant.delete']::text[];

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.name LIKE 'product_variant.%';

DELETE FROM public.permissions
WHERE name LIKE 'product_variant.%';
