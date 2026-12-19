-- migrate:up
ALTER TABLE public.orders
    DROP CONSTRAINT IF EXISTS orders_order_number_key;

ALTER TABLE public.orders
    DROP CONSTRAINT IF EXISTS orders_store_id_order_number_key;

ALTER TABLE public.orders
    ALTER COLUMN order_number DROP DEFAULT;

ALTER TABLE public.orders
    ALTER COLUMN order_number TYPE integer
    USING (
        CASE
            WHEN regexp_replace(order_number::text, '[^0-9]', '', 'g') <> ''
                THEN regexp_replace(order_number::text, '[^0-9]', '', 'g')::integer
            ELSE NULL
        END
    );

WITH missing_rows AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY created_at, id) AS rn
    FROM public.orders
    WHERE order_number IS NULL
),
max_existing AS (
    SELECT COALESCE(MAX(order_number), 0) AS max_num
    FROM public.orders
)
UPDATE public.orders o
SET order_number = max_existing.max_num + missing_rows.rn
FROM missing_rows, max_existing
WHERE o.id = missing_rows.id;

ALTER TABLE public.orders
    ALTER COLUMN order_number SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'S'
          AND c.relname = 'orders_order_number_seq'
          AND n.nspname = 'public'
    ) THEN
        CREATE SEQUENCE public.orders_order_number_seq;
    END IF;
END
$$;

DO $$
DECLARE
    v_max_order_number bigint;
BEGIN
    SELECT COALESCE(MAX(order_number), 0)::bigint
    INTO v_max_order_number
    FROM public.orders;

    PERFORM setval(
        'public.orders_order_number_seq',
        GREATEST(v_max_order_number, 1),
        v_max_order_number >= 1
    );
END
$$;

ALTER TABLE public.orders
    ALTER COLUMN order_number SET DEFAULT nextval('public.orders_order_number_seq');

ALTER TABLE public.orders
    ADD CONSTRAINT orders_order_number_key UNIQUE (order_number);

-- migrate:down
ALTER TABLE public.orders
    DROP CONSTRAINT IF EXISTS orders_order_number_key;

ALTER TABLE public.orders
    ALTER COLUMN order_number DROP DEFAULT;

ALTER TABLE public.orders
    ALTER COLUMN order_number TYPE character varying(50)
    USING order_number::character varying;

ALTER TABLE public.orders
    ADD CONSTRAINT orders_order_number_key UNIQUE (order_number);

DROP SEQUENCE IF EXISTS public.orders_order_number_seq;
