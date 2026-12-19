-- migrate:up

DROP TRIGGER IF EXISTS trg_chain_settlements_serial_number ON public.chain_settlements;
DROP FUNCTION IF EXISTS public.set_chain_settlement_serial_number();

ALTER TABLE public.chain_settlements
  ALTER COLUMN serial_number TYPE text
  USING (
    CASE
      WHEN serial_number IS NULL THEN NULL
      ELSE
        'CS/'
        || EXTRACT(YEAR FROM (created_at AT TIME ZONE 'Asia/Kolkata'))::integer::text
        || '/'
        || serial_number::text
    END
  );

ALTER TABLE public.chain_settlements
  ALTER COLUMN serial_number DROP DEFAULT;

CREATE OR REPLACE FUNCTION public.set_chain_settlement_serial_number()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_year integer;
BEGIN
  IF NEW.serial_number IS NULL OR NEW.serial_number = '' THEN
    v_year := EXTRACT(YEAR FROM (COALESCE(NEW.created_at, NOW()) AT TIME ZONE 'Asia/Kolkata'))::integer;
    NEW.serial_number :=
      'CS/'
      || v_year::text
      || '/'
      || nextval('public.chain_settlements_serial_number_seq')::text;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_chain_settlements_serial_number
BEFORE INSERT ON public.chain_settlements
FOR EACH ROW
EXECUTE FUNCTION public.set_chain_settlement_serial_number();

-- migrate:down

DROP TRIGGER IF EXISTS trg_chain_settlements_serial_number ON public.chain_settlements;
DROP FUNCTION IF EXISTS public.set_chain_settlement_serial_number();

ALTER TABLE public.chain_settlements
  ALTER COLUMN serial_number TYPE integer
  USING (
    CASE
      WHEN serial_number IS NULL OR split_part(serial_number, '/', 3) !~ '^[0-9]+$' THEN NULL
      ELSE split_part(serial_number, '/', 3)::integer
    END
  );

WITH max_serial AS (
  SELECT MAX(serial_number) AS max_val
  FROM public.chain_settlements
  WHERE serial_number IS NOT NULL
)
SELECT
  CASE
    WHEN max_val IS NULL OR max_val < 1 THEN setval('public.chain_settlements_serial_number_seq', 1, false)
    ELSE setval('public.chain_settlements_serial_number_seq', max_val, true)
  END
FROM max_serial;

ALTER TABLE public.chain_settlements
  ALTER COLUMN serial_number SET DEFAULT nextval('public.chain_settlements_serial_number_seq'::regclass);
