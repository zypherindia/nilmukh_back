-- migrate:up
INSERT INTO public.permissions (name) VALUES
    ('party.client.phone_number.read'),
    ('party.supplier.phone_number.read'),
    ('party.store.phone_number.read')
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
                || CASE WHEN 'party.client.read' = ANY(uwr2.permissions)
                    THEN ARRAY['party.client.phone_number.read']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'party.supplier.read' = ANY(uwr2.permissions)
                    THEN ARRAY['party.supplier.phone_number.read']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'party.store.read' = ANY(uwr2.permissions)
                    THEN ARRAY['party.store.phone_number.read']::text[] ELSE ARRAY[]::text[] END
            ) AS x
        ) AS new_perms
    FROM public.user_store_wise_role_permission uwr2
    WHERE uwr2.permissions && ARRAY[
        'party.client.read', 'party.supplier.read', 'party.store.read'
    ]::text[]
) sub
WHERE uwr.id = sub.id
  AND uwr.permissions IS DISTINCT FROM sub.new_perms;

-- migrate:down
UPDATE public.user_store_wise_role_permission
SET permissions = array_remove(
        array_remove(
            array_remove(permissions, 'party.client.phone_number.read'),
            'party.supplier.phone_number.read'
        ),
        'party.store.phone_number.read'
    ),
    updated_at = NOW()
WHERE permissions && ARRAY[
    'party.client.phone_number.read',
    'party.supplier.phone_number.read',
    'party.store.phone_number.read'
]::text[];

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.name LIKE 'party.%.phone_number.read';

DELETE FROM public.permissions
WHERE name LIKE 'party.%.phone_number.read';
