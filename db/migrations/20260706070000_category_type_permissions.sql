-- migrate:up
INSERT INTO public.permissions (name) VALUES
    ('category_type.read'),
    ('category_type.create'),
    ('category_type.update'),
    ('category_type.delete')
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
                || CASE WHEN 'category.read' = ANY(uwr2.permissions) THEN ARRAY['category_type.read']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'category.create' = ANY(uwr2.permissions) THEN ARRAY['category_type.create']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'category.update' = ANY(uwr2.permissions) THEN ARRAY['category_type.update']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'category.delete' = ANY(uwr2.permissions) THEN ARRAY['category_type.delete']::text[] ELSE ARRAY[]::text[] END
            ) AS x
        ) AS new_perms
    FROM public.user_store_wise_role_permission uwr2
    WHERE uwr2.permissions && ARRAY['category.read', 'category.create', 'category.update', 'category.delete']::text[]
) sub
WHERE uwr.id = sub.id
  AND uwr.permissions IS DISTINCT FROM sub.new_perms;

-- migrate:down
UPDATE public.user_store_wise_role_permission
SET permissions = array_remove(
        array_remove(
            array_remove(array_remove(permissions, 'category_type.read'), 'category_type.create'),
            'category_type.update'
        ),
        'category_type.delete'
    ),
    updated_at = NOW()
WHERE permissions && ARRAY['category_type.read', 'category_type.create', 'category_type.update', 'category_type.delete']::text[];

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.name LIKE 'category_type.%';

DELETE FROM public.permissions
WHERE name LIKE 'category_type.%';
