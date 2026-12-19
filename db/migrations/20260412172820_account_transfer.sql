-- migrate:up

ALTER TABLE account_transactions DROP CONSTRAINT cc_store_account_transactions_category;

ALTER TABLE account_transactions ADD CONSTRAINT cc_store_account_transactions_category
  CHECK ((category)::text = ANY ((ARRAY[
    'party_payment'::character varying,
    'expense'::character varying,
    'other'::character varying,
    'employee_payment'::character varying,
    'account_transfer'::character varying
  ])::text[]));

-- migrate:down

ALTER TABLE account_transactions DROP CONSTRAINT cc_store_account_transactions_category;

ALTER TABLE account_transactions ADD CONSTRAINT cc_store_account_transactions_category
  CHECK ((category)::text = ANY ((ARRAY[
    'party_payment'::character varying,
    'expense'::character varying,
    'other'::character varying,
    'employee_payment'::character varying
  ])::text[]));
