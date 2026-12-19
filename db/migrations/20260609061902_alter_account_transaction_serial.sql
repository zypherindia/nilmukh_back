-- migrate:up
-- Format: AT/{financial_year}/{8-char} — same pattern as SI/{fy}/{transaction_number}

DROP TRIGGER IF EXISTS trg_account_transactions_serial_number ON public.account_transactions;
DROP FUNCTION IF EXISTS public.set_account_transaction_serial();

ALTER TABLE public.account_transactions
  ALTER COLUMN serial_number TYPE text;

UPDATE public.account_transactions at
SET serial_number =
  'AT/'
  || (
    CASE
      WHEN EXTRACT(MONTH FROM (at.date AT TIME ZONE 'Asia/Kolkata')) < 4
        THEN (EXTRACT(YEAR FROM (at.date AT TIME ZONE 'Asia/Kolkata'))::int - 1)::text
      ELSE EXTRACT(YEAR FROM (at.date AT TIME ZONE 'Asia/Kolkata'))::text
    END
  )
  || '/'
  || CASE
    WHEN at.serial_number ~ '^AT/[0-9]+/' THEN upper(substr(md5(at.id::text), 1, 8))
    WHEN length(at.serial_number) = 8 THEN at.serial_number
    ELSE upper(substr(md5(at.id::text), 1, 8))
  END
WHERE at.serial_number IS NOT NULL;

CREATE OR REPLACE FUNCTION public.set_account_transaction_serial()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  fy integer;
  code text;
BEGIN
  IF NEW.serial_number IS NULL OR NEW.serial_number = '' THEN
    fy :=
      CASE
        WHEN EXTRACT(MONTH FROM (COALESCE(NEW.date, NOW()) AT TIME ZONE 'Asia/Kolkata')) < 4
          THEN EXTRACT(YEAR FROM (COALESCE(NEW.date, NOW()) AT TIME ZONE 'Asia/Kolkata'))::int - 1
        ELSE EXTRACT(YEAR FROM (COALESCE(NEW.date, NOW()) AT TIME ZONE 'Asia/Kolkata'))::int
      END;

    LOOP
      code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
      NEW.serial_number := 'AT/' || fy::text || '/' || code;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.account_transactions WHERE serial_number = NEW.serial_number
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_account_transactions_serial_number
BEFORE INSERT ON public.account_transactions
FOR EACH ROW
EXECUTE FUNCTION public.set_account_transaction_serial();

DROP SEQUENCE IF EXISTS public.account_transaction_serial_seq;

-- migrate:down
DROP TRIGGER IF EXISTS trg_account_transactions_serial_number ON public.account_transactions;
DROP FUNCTION IF EXISTS public.set_account_transaction_serial();

CREATE SEQUENCE IF NOT EXISTS public.account_transaction_serial_seq;

WITH numbered AS (
  SELECT
    id,
    row_number() OVER (ORDER BY date, created_at, id)::bigint AS seq
  FROM public.account_transactions
),
formatted AS (
  SELECT
    n.id,
    'AT/'
    || (
      CASE
        WHEN EXTRACT(MONTH FROM (at.date AT TIME ZONE 'Asia/Kolkata')) < 4
          THEN (EXTRACT(YEAR FROM (at.date AT TIME ZONE 'Asia/Kolkata'))::int - 1)::text
        ELSE EXTRACT(YEAR FROM (at.date AT TIME ZONE 'Asia/Kolkata'))::text
      END
    )
    || '/'
    || n.seq::text AS serial_number
  FROM numbered n
  JOIN public.account_transactions at ON at.id = n.id
)
UPDATE public.account_transactions at
SET serial_number = f.serial_number
FROM formatted f
WHERE at.id = f.id;

WITH max_suffix AS (
  SELECT MAX((NULLIF(split_part(serial_number, '/', 3), ''))::bigint) AS max_val
  FROM public.account_transactions
  WHERE split_part(serial_number, '/', 3) ~ '^[0-9]+$'
)
SELECT
  CASE
    WHEN max_val IS NULL OR max_val < 1 THEN setval('public.account_transaction_serial_seq', 1, false)
    ELSE setval('public.account_transaction_serial_seq', max_val, true)
  END
FROM max_suffix;

CREATE OR REPLACE FUNCTION public.set_account_transaction_serial()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  fy integer;
BEGIN
  IF NEW.serial_number IS NULL OR NEW.serial_number = '' THEN
    fy :=
      CASE
        WHEN EXTRACT(MONTH FROM (COALESCE(NEW.date, NOW()) AT TIME ZONE 'Asia/Kolkata')) < 4
          THEN EXTRACT(YEAR FROM (COALESCE(NEW.date, NOW()) AT TIME ZONE 'Asia/Kolkata'))::int - 1
        ELSE EXTRACT(YEAR FROM (COALESCE(NEW.date, NOW()) AT TIME ZONE 'Asia/Kolkata'))::int
      END;

    NEW.serial_number :=
      'AT/'
      || fy::text
      || '/'
      || nextval('public.account_transaction_serial_seq')::text;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_account_transactions_serial_number
BEFORE INSERT ON public.account_transactions
FOR EACH ROW
EXECUTE FUNCTION public.set_account_transaction_serial();
