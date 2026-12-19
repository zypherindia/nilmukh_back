-- migrate:up

INSERT INTO public.permissions (name) VALUES
    ('party.client.read'),
    ('party.client.create'),
    ('party.client.update'),
    ('party.client.delete'),
    ('party.client.search'),
    ('party.supplier.read'),
    ('party.supplier.create'),
    ('party.supplier.update'),
    ('party.supplier.delete'),
    ('party.supplier.search'),
    ('party.store.read'),
    ('party.store.create'),
    ('party.store.update'),
    ('party.store.delete'),
    ('party.store.search')
ON CONFLICT (name) DO NOTHING;

-- Expand legacy party.* on user store assignments
UPDATE public.user_store_wise_role_permission uwr
SET permissions = sub.new_perms,
    updated_at = CURRENT_TIMESTAMP
FROM (
    SELECT
        uwr2.id,
        array_agg(DISTINCT mapped.perm ORDER BY mapped.perm) AS new_perms
    FROM public.user_store_wise_role_permission uwr2
    CROSS JOIN LATERAL unnest(uwr2.permissions) AS old(name)
    CROSS JOIN LATERAL (
        SELECT unnest(
            CASE old.name
                WHEN 'party.read' THEN ARRAY[
                    'party.client.read', 'party.supplier.read', 'party.store.read']
                WHEN 'party.create' THEN ARRAY[
                    'party.client.create', 'party.supplier.create', 'party.store.create']
                WHEN 'party.update' THEN ARRAY[
                    'party.client.update', 'party.supplier.update', 'party.store.update']
                WHEN 'party.delete' THEN ARRAY[
                    'party.client.delete', 'party.supplier.delete', 'party.store.delete']
                ELSE ARRAY[old.name]::text[]
            END
        ) AS perm
    ) mapped
    WHERE uwr2.permissions && ARRAY['party.read', 'party.create', 'party.update', 'party.delete']::text[]
    GROUP BY uwr2.id
) sub
WHERE uwr.id = sub.id;

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.name IN ('party.read', 'party.create', 'party.update', 'party.delete');

DELETE FROM public.permissions
WHERE name IN ('party.read', 'party.create', 'party.update', 'party.delete');

-- migrate:down

INSERT INTO public.permissions (name) VALUES
    ('party.read'),
    ('party.create'),
    ('party.update')
ON CONFLICT (name) DO NOTHING;

DELETE FROM public.permissions
WHERE name LIKE 'party.client.%'
   OR name LIKE 'party.supplier.%'
   OR name LIKE 'party.store.%';
