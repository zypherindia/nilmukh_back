-- migrate:up
-- Serial format: AT/{financial_year}/{numeric_suffix}

DROP TRIGGER IF EXISTS trg_account_transactions_serial_number ON public.account_transactions;
DROP FUNCTION IF EXISTS public.set_account_transaction_serial();

-- Convert serial_number to TEXT with formatted value
ALTER TABLE public.account_transactions
  ALTER COLUMN serial_number TYPE text
  USING (
    CASE
      WHEN serial_number IS NULL THEN NULL
      ELSE
        'AT/'
        || (
          CASE
            WHEN EXTRACT(MONTH FROM (date AT TIME ZONE 'Asia/Kolkata')) < 4
              THEN (EXTRACT(YEAR FROM (date AT TIME ZONE 'Asia/Kolkata'))::int - 1)::text
            ELSE EXTRACT(YEAR FROM (date AT TIME ZONE 'Asia/Kolkata'))::text
          END
        )
        || '/'
        || serial_number::text
    END
  );

-- Create sequence if not exists
CREATE SEQUENCE IF NOT EXISTS account_transaction_serial_seq;

-- Sync sequence with existing max suffix
WITH max_suffix AS (
  SELECT MAX((NULLIF(split_part(serial_number, '/', 3), ''))::bigint) AS max_val
  FROM public.account_transactions
  WHERE serial_number IS NOT NULL
    AND split_part(serial_number, '/', 3) ~ '^[0-9]+$'
)
SELECT
  CASE
    WHEN max_val IS NULL OR max_val < 1 THEN setval('account_transaction_serial_seq', 1, false)
    ELSE setval('account_transaction_serial_seq', max_val, true)
  END
FROM max_suffix;

-- Function to assign serial
CREATE OR REPLACE FUNCTION public.set_account_transaction_serial()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  fy integer;
BEGIN
  IF NEW.serial_number IS NULL THEN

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
      || nextval('account_transaction_serial_seq')::text;

  END IF;

  RETURN NEW;
END;
$$;

-- Trigger (on INSERT like original)
CREATE TRIGGER trg_account_transactions_serial_number
BEFORE INSERT ON public.account_transactions
FOR EACH ROW
EXECUTE FUNCTION public.set_account_transaction_serial();

-- migrate:down
DROP TRIGGER IF EXISTS trg_account_transactions_serial_number ON public.account_transactions;
DROP FUNCTION IF EXISTS public.set_account_transaction_serial();

-- Convert back to integer
ALTER TABLE public.account_transactions
  ALTER COLUMN serial_number TYPE integer
  USING (
    CASE
      WHEN serial_number IS NULL OR split_part(serial_number, '/', 3) !~ '^[0-9]+$'
        THEN NULL
      ELSE split_part(serial_number, '/', 3)::integer
    END
  );

-- Reset sequence
WITH max_serial AS (
  SELECT MAX(serial_number) AS max_val
  FROM public.account_transactions
  WHERE serial_number IS NOT NULL
)
SELECT
  CASE
    WHEN max_val IS NULL OR max_val < 1 THEN setval('account_transaction_serial_seq', 1, false)
    ELSE setval('account_transaction_serial_seq', max_val, true)
  END
FROM max_serial;

-- Restore simple trigger
CREATE OR REPLACE FUNCTION public.set_account_transaction_serial()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.serial_number IS NULL THEN
    NEW.serial_number := nextval('account_transaction_serial_seq');
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_account_transactions_serial_number
BEFORE INSERT ON public.account_transactions
FOR EACH ROW
EXECUTE FUNCTION public.set_account_transaction_serial();