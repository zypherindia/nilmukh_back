-- migrate:up
ALTER TABLE public.transactions
  ADD COLUMN transaction_number character varying(8);

UPDATE public.transactions
SET transaction_number = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
WHERE transaction_number IS NULL;

ALTER TABLE public.transactions
  ALTER COLUMN transaction_number SET NOT NULL;

ALTER TABLE public.transactions
  ADD CONSTRAINT uq_transactions_transaction_number UNIQUE (transaction_number);

ALTER TABLE public.transactions
  DROP COLUMN serial_number;

-- migrate:down
ALTER TABLE public.transactions
  ADD COLUMN serial_number integer;

WITH numbered AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY store_id, type
      ORDER BY created_at, id
    )::integer AS serial_number
  FROM public.transactions
)
UPDATE public.transactions t
SET serial_number = n.serial_number
FROM numbered n
WHERE t.id = n.id;

ALTER TABLE public.transactions
  ALTER COLUMN serial_number SET NOT NULL;

ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS uq_transactions_transaction_number;

ALTER TABLE public.transactions
  DROP COLUMN transaction_number;

