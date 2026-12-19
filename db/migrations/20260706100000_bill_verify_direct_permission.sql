-- migrate:up
INSERT INTO public.permissions (name) VALUES
    ('bill.verify.direct')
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
                    WHEN 'bill.verify.update' = ANY(uwr2.permissions)
                    THEN ARRAY['bill.verify.direct']::text[]
                    ELSE ARRAY[]::text[]
                END
            ) AS x
        ) AS new_perms
    FROM public.user_store_wise_role_permission uwr2
    WHERE 'bill.verify.update' = ANY(uwr2.permissions)
) sub
WHERE uwr.id = sub.id
  AND uwr.permissions IS DISTINCT FROM sub.new_perms;

-- migrate:down
UPDATE public.user_store_wise_role_permission
SET permissions = array_remove(permissions, 'bill.verify.direct'),
    updated_at = NOW()
WHERE 'bill.verify.direct' = ANY(permissions);

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.name = 'bill.verify.direct';

DELETE FROM public.permissions
WHERE name = 'bill.verify.direct';
