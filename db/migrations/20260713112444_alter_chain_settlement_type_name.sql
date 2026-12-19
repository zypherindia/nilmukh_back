-- migrate:up
-- Rename customer_to_another_store → store_account_to_another_store_account

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_store_account_supplier;

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_another_store;

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_chain_type;

UPDATE public.chain_settlements
SET chain_type = 'store_account_to_another_store_account'
WHERE chain_type = 'customer_to_another_store';

UPDATE public.account_transactions
SET meta = jsonb_set(meta, '{chain_type}', '"store_account_to_another_store_account"')
WHERE meta->>'chain_type' = 'customer_to_another_store';

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_chain_type CHECK (
        chain_type IN (
            'customer_to_same_store_supplier',
            'store_account_to_another_store_account',
            'customer_to_another_store_supplier',
            'customer_to_another_store_cash',
            'store_account_to_another_store_account_supplier'
        )
    );

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_another_store CHECK (
        chain_type NOT IN ('store_account_to_another_store_account', 'customer_to_another_store_cash') OR (
            receiver_store_id   IS NOT NULL AND
            receiver_account_id IS NOT NULL AND
            payee_party_id      IS NULL AND
            payee_store_id      IS NULL
        )
    );

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_store_account_supplier CHECK (
        chain_type != 'store_account_to_another_store_account_supplier' OR (
            receiver_store_id   IS NOT NULL AND
            receiver_account_id IS NOT NULL AND
            payee_party_id      IS NOT NULL AND
            payee_store_id      IS NOT NULL AND
            payee_store_id      = receiver_store_id AND
            payer_store_id      != receiver_store_id
        )
    );

-- migrate:down

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_store_account_supplier;

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_another_store;

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_chain_type;

UPDATE public.chain_settlements
SET chain_type = 'customer_to_another_store'
WHERE chain_type = 'store_account_to_another_store_account';

UPDATE public.account_transactions
SET meta = jsonb_set(meta, '{chain_type}', '"customer_to_another_store"')
WHERE meta->>'chain_type' = 'store_account_to_another_store_account';

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_chain_type CHECK (
        chain_type IN (
            'customer_to_same_store_supplier',
            'customer_to_another_store',
            'customer_to_another_store_supplier',
            'customer_to_another_store_cash',
            'store_account_to_another_store_account_supplier'
        )
    );

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_another_store CHECK (
        chain_type NOT IN ('customer_to_another_store', 'customer_to_another_store_cash') OR (
            receiver_store_id   IS NOT NULL AND
            receiver_account_id IS NOT NULL AND
            payee_party_id      IS NULL AND
            payee_store_id      IS NULL
        )
    );

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_store_account_supplier CHECK (
        chain_type != 'store_account_to_another_store_account_supplier' OR (
            receiver_store_id   IS NOT NULL AND
            receiver_account_id IS NOT NULL AND
            payee_party_id      IS NOT NULL AND
            payee_store_id      IS NOT NULL AND
            payee_store_id      = receiver_store_id AND
            payer_store_id      != receiver_store_id
        )
    );
