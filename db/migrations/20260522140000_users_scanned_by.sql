-- migrate:up
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS type VARCHAR(20) NOT NULL DEFAULT 'manager';

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS ck_users_scanned_by;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'users' AND column_name = 'scanned_by'
  ) THEN
    UPDATE users SET type = scanned_by WHERE scanned_by IS NOT NULL;
    ALTER TABLE users DROP COLUMN scanned_by;
  END IF;
END $$;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS ck_users_type;

ALTER TABLE users
  ADD CONSTRAINT ck_users_type
  CHECK (type IN ('manager', 'scanner'));

ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS scanned_by uuid REFERENCES users(id);

-- migrate:down
ALTER TABLE transactions DROP COLUMN IF EXISTS scanned_by;

ALTER TABLE users DROP CONSTRAINT IF EXISTS ck_users_type;
ALTER TABLE users DROP COLUMN IF EXISTS type;
