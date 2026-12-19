-- migrate:up
UPDATE user_permissions
SET permissions = permissions || ARRAY['inventory.transaction.read']::text[]
WHERE 'inventory.read' = ANY(permissions)
  AND NOT ('inventory.transaction.read' = ANY(permissions));

-- migrate:down
UPDATE user_permissions
SET permissions = array_remove(permissions, 'inventory.transaction.read')
WHERE 'inventory.transaction.read' = ANY(permissions);
