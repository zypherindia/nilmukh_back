-- migrate:up
INSERT INTO public.permissions (name) VALUES
    ('party.client.analytics'),
    ('party.store.analytics')
ON CONFLICT (name) DO NOTHING;

-- Grant analytics to users who already have party read (backward compatible)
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
                    WHEN 'party.client.read' = ANY(uwr2.permissions)
                    THEN ARRAY['party.client.analytics']::text[]
                    ELSE ARRAY[]::text[]
                END
                || CASE
                    WHEN 'party.store.read' = ANY(uwr2.permissions)
                    THEN ARRAY['party.store.analytics']::text[]
                    ELSE ARRAY[]::text[]
                END
            ) AS x
        ) AS new_perms
    FROM public.user_store_wise_role_permission uwr2
    WHERE 'party.client.read' = ANY(uwr2.permissions)
       OR 'party.store.read' = ANY(uwr2.permissions)
) sub
WHERE uwr.id = sub.id
  AND uwr.permissions IS DISTINCT FROM sub.new_perms;

-- migrate:down
UPDATE public.user_store_wise_role_permission
SET permissions = array_remove(
        array_remove(permissions, 'party.client.analytics'),
        'party.store.analytics'
    ),
    updated_at = NOW()
WHERE 'party.client.analytics' = ANY(permissions)
   OR 'party.store.analytics' = ANY(permissions);

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.name IN ('party.client.analytics', 'party.store.analytics');

DELETE FROM public.permissions
WHERE name IN ('party.client.analytics', 'party.store.analytics');
