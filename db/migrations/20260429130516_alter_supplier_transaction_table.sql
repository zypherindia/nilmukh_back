-- migrate:up

ALTER TABLE supplier_transactions ADD COLUMN IF NOT EXISTS purchanse_transaction_id UUID;
ALTER TABLE supplier_transactions ADD CONSTRAINT fk_supplier_transactions_purchanse_transaction_id FOREIGN KEY (purchanse_transaction_id) REFERENCES transactions(id);


-- migrate:down

ALTER TABLE supplier_transactions DROP CONSTRAINT IF EXISTS fk_supplier_transactions_purchanse_transaction_id;
ALTER TABLE supplier_transactions DROP COLUMN IF EXISTS purchanse_transaction_id;