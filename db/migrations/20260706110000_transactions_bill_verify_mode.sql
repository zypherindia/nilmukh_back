-- migrate:up
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS bill_verify_mode text;

ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS chk_transactions_bill_verify_mode;

ALTER TABLE public.transactions
  ADD CONSTRAINT chk_transactions_bill_verify_mode
  CHECK (bill_verify_mode IS NULL OR bill_verify_mode IN ('scanned', 'direct'));

-- migrate:down
ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS chk_transactions_bill_verify_mode;

ALTER TABLE public.transactions
  DROP COLUMN IF EXISTS bill_verify_mode;
