-- migrate:up
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_scanned_by_fkey;

UPDATE transactions t
SET scanned_by = NULL
WHERE scanned_by IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM employees e WHERE e.id = t.scanned_by);

ALTER TABLE transactions
  ADD CONSTRAINT transactions_scanned_by_fkey
  FOREIGN KEY (scanned_by) REFERENCES employees(id);

-- migrate:down
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_scanned_by_fkey;

UPDATE transactions t
SET scanned_by = NULL
WHERE scanned_by IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = t.scanned_by);

ALTER TABLE transactions
  ADD CONSTRAINT transactions_scanned_by_fkey
  FOREIGN KEY (scanned_by) REFERENCES users(id);
