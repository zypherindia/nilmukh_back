-- migrate:up

DROP TRIGGER IF EXISTS trg_stock_transfers_serial_number ON public.stock_transfers;
DROP FUNCTION IF EXISTS public.set_stock_transfer_serial_number();

ALTER TABLE public.stock_transfers
  ALTER COLUMN serial_number TYPE text
  USING (
    CASE
      WHEN serial_number IS NULL THEN NULL
      ELSE
        'ST/'
        || EXTRACT(YEAR FROM (created_at AT TIME ZONE 'Asia/Kolkata'))::integer::text
        || '/'
        || serial_number::text
    END
  );

CREATE SEQUENCE IF NOT EXISTS public.stock_transfers_serial_number_seq;

WITH max_suffix AS (
  SELECT MAX((NULLIF(split_part(st.serial_number, '/', 3), ''))::bigint) AS max_val
  FROM public.stock_transfers st
  WHERE st.serial_number IS NOT NULL
    AND split_part(st.serial_number, '/', 3) ~ '^[0-9]+$'
)
SELECT
  CASE
    WHEN max_val IS NULL OR max_val < 1 THEN setval('public.stock_transfers_serial_number_seq', 1, false)
    ELSE setval('public.stock_transfers_serial_number_seq', max_val, true)
  END
FROM max_suffix;

CREATE OR REPLACE FUNCTION public.set_stock_transfer_serial_number()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_year integer;
BEGIN
  IF NEW.serial_number IS NULL OR NEW.serial_number = '' THEN
    v_year := EXTRACT(YEAR FROM (COALESCE(NEW.created_at, NOW()) AT TIME ZONE 'Asia/Kolkata'))::integer;
    NEW.serial_number :=
      'ST/'
      || v_year::text
      || '/'
      || nextval('public.stock_transfers_serial_number_seq')::text;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_stock_transfers_serial_number
BEFORE INSERT ON public.stock_transfers
FOR EACH ROW
EXECUTE FUNCTION public.set_stock_transfer_serial_number();

-- migrate:down

DROP TRIGGER IF EXISTS trg_stock_transfers_serial_number ON public.stock_transfers;
DROP FUNCTION IF EXISTS public.set_stock_transfer_serial_number();

ALTER TABLE public.stock_transfers
  ALTER COLUMN serial_number TYPE integer
  USING (
    CASE
      WHEN serial_number IS NULL OR split_part(serial_number, '/', 3) !~ '^[0-9]+$' THEN NULL
      ELSE split_part(serial_number, '/', 3)::integer
    END
  );

WITH max_serial AS (
  SELECT MAX(serial_number) AS max_val
  FROM public.stock_transfers
  WHERE serial_number IS NOT NULL
)
SELECT
  CASE
    WHEN max_val IS NULL OR max_val < 1 THEN setval('public.stock_transfers_serial_number_seq', 1, false)
    ELSE setval('public.stock_transfers_serial_number_seq', max_val, true)
  END
FROM max_serial;
