-- migrate:up
ALTER TABLE stock_counts
  ADD COLUMN IF NOT EXISTS completed_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS profit_loss_total numeric(14, 2);

UPDATE stock_counts
SET completed_at = updated_at
WHERE is_completed = true AND completed_at IS NULL;

-- migrate:down
ALTER TABLE stock_counts
  DROP COLUMN IF EXISTS completed_at,
  DROP COLUMN IF EXISTS profit_loss_total;
