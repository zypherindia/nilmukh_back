-- migrate:up

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['orders', 'parties', 'cities', 'customer_addresses']
  LOOP
    EXECUTE format(
      'DELETE FROM public.%I a
       USING (
         SELECT ctid
         FROM (
           SELECT ctid, ROW_NUMBER() OVER (PARTITION BY id ORDER BY ctid ASC) AS rn
           FROM public.%I
         ) ranked
         WHERE rn > 1
       ) dupes
       WHERE a.ctid = dupes.ctid',
      tbl, tbl
    );

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = format('public.%I', tbl)::regclass
        AND contype = 'p'
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I PRIMARY KEY (id)',
        tbl,
        'pk_' || tbl
      );
    END IF;
  END LOOP;
END $$;

-- migrate:down

ALTER TABLE public.customer_addresses DROP CONSTRAINT IF EXISTS pk_customer_addresses;
ALTER TABLE public.cities DROP CONSTRAINT IF EXISTS pk_cities;
ALTER TABLE public.parties DROP CONSTRAINT IF EXISTS pk_parties;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS pk_orders;
