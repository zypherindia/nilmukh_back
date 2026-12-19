-- migrate:up
-- Optional: run only if 20260519150000 was applied and you want schema without invoice columns
DROP TABLE IF EXISTS payment_allocations;

ALTER TABLE transactions
  DROP CONSTRAINT IF EXISTS cc_transactions_payment_status,
  DROP COLUMN IF EXISTS payment_status,
  DROP COLUMN IF EXISTS due_date,
  DROP COLUMN IF EXISTS pending_amount,
  DROP COLUMN IF EXISTS paid_amount;

-- migrate:down
