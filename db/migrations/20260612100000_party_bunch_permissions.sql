-- migrate:up
INSERT INTO public.permissions (name) VALUES
    ('party.client.bunch.read'),
    ('party.client.bunch.create'),
    ('party.client.bunch.update'),
    ('party.supplier.bunch.read'),
    ('party.supplier.bunch.create'),
    ('party.supplier.bunch.update'),
    ('party.store.bunch.read'),
    ('party.store.bunch.create'),
    ('party.store.bunch.update')
ON CONFLICT (name) DO NOTHING;

-- Grant bunch permissions from existing party read/update (backward compatible)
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
                    THEN ARRAY['party.client.bunch.read']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'party.client.update' = ANY(uwr2.permissions)
                    THEN ARRAY['party.client.bunch.create', 'party.client.bunch.update']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'party.supplier.read' = ANY(uwr2.permissions)
                    THEN ARRAY['party.supplier.bunch.read']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'party.supplier.update' = ANY(uwr2.permissions)
                    THEN ARRAY['party.supplier.bunch.create', 'party.supplier.bunch.update']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'party.store.read' = ANY(uwr2.permissions)
                    THEN ARRAY['party.store.bunch.read']::text[] ELSE ARRAY[]::text[] END
                || CASE WHEN 'party.store.update' = ANY(uwr2.permissions)
                    THEN ARRAY['party.store.bunch.create', 'party.store.bunch.update']::text[] ELSE ARRAY[]::text[] END
            ) AS x
        ) AS new_perms
    FROM public.user_store_wise_role_permission uwr2
    WHERE uwr2.permissions && ARRAY[
        'party.client.read', 'party.client.update',
        'party.supplier.read', 'party.supplier.update',
        'party.store.read', 'party.store.update'
    ]::text[]
) sub
WHERE uwr.id = sub.id
  AND uwr.permissions IS DISTINCT FROM sub.new_perms;

-- migrate:down
UPDATE public.user_store_wise_role_permission
SET permissions = array_remove(
        array_remove(
            array_remove(permissions, 'party.client.bunch.read'),
            'party.client.bunch.create'
        ),
        'party.client.bunch.update'
    ),
    updated_at = NOW()
WHERE permissions && ARRAY['party.client.bunch.read', 'party.client.bunch.create', 'party.client.bunch.update']::text[];

UPDATE public.user_store_wise_role_permission
SET permissions = array_remove(
        array_remove(
            array_remove(permissions, 'party.supplier.bunch.read'),
            'party.supplier.bunch.create'
        ),
        'party.supplier.bunch.update'
    ),
    updated_at = NOW()
WHERE permissions && ARRAY['party.supplier.bunch.read', 'party.supplier.bunch.create', 'party.supplier.bunch.update']::text[];

UPDATE public.user_store_wise_role_permission
SET permissions = array_remove(
        array_remove(
            array_remove(permissions, 'party.store.bunch.read'),
            'party.store.bunch.create'
        ),
        'party.store.bunch.update'
    ),
    updated_at = NOW()
WHERE permissions && ARRAY['party.store.bunch.read', 'party.store.bunch.create', 'party.store.bunch.update']::text[];

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.name LIKE 'party.%.bunch.%';

DELETE FROM public.permissions
WHERE name LIKE 'party.%.bunch.%';
