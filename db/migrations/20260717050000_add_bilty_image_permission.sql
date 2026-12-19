-- migrate:up
INSERT INTO public.permissions (name) VALUES
    ('bill.bilty_image.update'),
    ('bill.bilty_image.delete')
ON CONFLICT (name) DO NOTHING;

UPDATE public.user_store_wise_role_permission uwr
SET permissions = sub.new_perms,
    updated_at = NOW()
FROM (
    SELECT
        uwr2.id,
        (
            SELECT array_agg(DISTINCT permission_name ORDER BY permission_name)
            FROM unnest(
                uwr2.permissions
                || CASE
                    WHEN 'transaction.update' = ANY(uwr2.permissions)
                    THEN ARRAY['bill.bilty_image.update']::text[]
                    ELSE ARRAY[]::text[]
                END
                || CASE
                    WHEN 'transaction.delete' = ANY(uwr2.permissions)
                    THEN ARRAY['bill.bilty_image.delete']::text[]
                    ELSE ARRAY[]::text[]
                END
            ) AS permission_name
        ) AS new_perms
    FROM public.user_store_wise_role_permission uwr2
    WHERE 'transaction.update' = ANY(uwr2.permissions)
       OR 'transaction.delete' = ANY(uwr2.permissions)
) sub
WHERE uwr.id = sub.id
  AND uwr.permissions IS DISTINCT FROM sub.new_perms;

-- migrate:down
UPDATE public.user_store_wise_role_permission
SET permissions = (
        SELECT array_agg(permission_name)
        FROM unnest(permissions) AS permission_name
        WHERE permission_name NOT IN (
            'bill.bilty_image.update',
            'bill.bilty_image.delete'
        )
    ),
    updated_at = NOW()
WHERE 'bill.bilty_image.update' = ANY(permissions)
   OR 'bill.bilty_image.delete' = ANY(permissions);

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.name IN ('bill.bilty_image.update', 'bill.bilty_image.delete');

DELETE FROM public.permissions
WHERE name IN ('bill.bilty_image.update', 'bill.bilty_image.delete');
