--migrate:up
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS currency_rate numeric(12,4) DEFAULT 1 NOT NULL,
  ADD COLUMN IF NOT EXISTS commission_party_id uuid,
  ADD COLUMN IF NOT EXISTS commission_amount numeric(12,2) DEFAULT 0 NOT NULL;

ALTER TABLE transactions
  ADD CONSTRAINT fk_transactions_commission_party_id
  FOREIGN KEY (commission_party_id) REFERENCES parties(id);

--migrate:down
ALTER TABLE transactions DROP COLUMN IF EXISTS currency_rate;
ALTER TABLE transactions DROP COLUMN IF EXISTS commission_party_id;
ALTER TABLE transactions DROP COLUMN IF EXISTS commission_amount;