-- migrate:up
ALTER TABLE parties DROP CONSTRAINT IF EXISTS uk_parties_code;

CREATE UNIQUE INDEX IF NOT EXISTS uk_parties_store_id_code_supplier
  ON parties (store_id, TRIM(code))
  WHERE type = 'supplier'
    AND code IS NOT NULL
    AND TRIM(code) <> '';

-- migrate:down
DROP INDEX IF EXISTS uk_parties_store_id_code_supplier;
ALTER TABLE parties ADD CONSTRAINT uk_parties_code UNIQUE (code);