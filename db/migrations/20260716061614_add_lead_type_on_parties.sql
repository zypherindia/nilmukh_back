-- migrate:up

ALTER TABLE parties DROP CONSTRAINT IF EXISTS cc_parties_type;
ALTER TABLE parties ADD CONSTRAINT cc_parties_type
  CHECK (type IN ('customer', 'supplier', 'store', 'lead'));

ALTER TABLE parties DROP CONSTRAINT IF EXISTS cc_parties_deal_type;
ALTER TABLE parties ADD CONSTRAINT cc_parties_deal_type CHECK (
  (type IN ('customer', 'lead') AND deal_type IN ('wholes_seller', 'retailer', 'reseller'))
  OR (type IN ('supplier', 'store') AND deal_type = 'supplier')
);

CREATE OR REPLACE FUNCTION public.set_parties_deal_type_default()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.deal_type IS NULL THEN
    NEW.deal_type := CASE
      WHEN NEW.type IN ('customer', 'lead') THEN 'wholes_seller'
      ELSE 'supplier'
    END;
  END IF;
  RETURN NEW;
END;
$$;

INSERT INTO public.permissions (name) VALUES
  ('party.lead.read'),
  ('party.lead.create'),
  ('party.lead.update'),
  ('party.lead.delete'),
  ('party.lead.search')
ON CONFLICT (name) DO NOTHING;

-- Users with client party perms also get matching lead perms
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
        WHEN 'party.client.read' THEN ARRAY['party.client.read', 'party.lead.read']
        WHEN 'party.client.create' THEN ARRAY['party.client.create', 'party.lead.create']
        WHEN 'party.client.update' THEN ARRAY['party.client.update', 'party.lead.update']
        WHEN 'party.client.delete' THEN ARRAY['party.client.delete', 'party.lead.delete']
        WHEN 'party.client.search' THEN ARRAY['party.client.search', 'party.lead.search']
        ELSE ARRAY[old.name]::text[]
      END
    ) AS perm
  ) mapped
  WHERE uwr2.permissions && ARRAY[
    'party.client.read', 'party.client.create', 'party.client.update',
    'party.client.delete', 'party.client.search'
  ]::text[]
  GROUP BY uwr2.id
) sub
WHERE uwr.id = sub.id;

-- migrate:down

DELETE FROM public.permissions
WHERE name LIKE 'party.lead.%';

ALTER TABLE parties DROP CONSTRAINT IF EXISTS cc_parties_deal_type;
ALTER TABLE parties ADD CONSTRAINT cc_parties_deal_type CHECK (
  (type = 'customer' AND deal_type IN ('wholes_seller', 'retailer', 'reseller'))
  OR (type IN ('supplier', 'store') AND deal_type = 'supplier')
);

ALTER TABLE parties DROP CONSTRAINT IF EXISTS cc_parties_type;
ALTER TABLE parties ADD CONSTRAINT cc_parties_type
  CHECK (type IN ('customer', 'supplier', 'store'));

CREATE OR REPLACE FUNCTION public.set_parties_deal_type_default()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.deal_type IS NULL THEN
    NEW.deal_type := CASE
      WHEN NEW.type = 'customer' THEN 'wholes_seller'
      ELSE 'supplier'
    END;
  END IF;
  RETURN NEW;
END;
$$;
