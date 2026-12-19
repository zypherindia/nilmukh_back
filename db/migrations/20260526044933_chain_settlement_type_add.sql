-- migrate:up

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_chain_type;

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_chain_type CHECK (
        chain_type IN (
            'customer_to_same_store_supplier',
            'customer_to_another_store',
            'customer_to_another_store_supplier',
            'customer_to_another_store_cash'
        )
    );

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_another_store;

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_another_store CHECK (
        chain_type NOT IN ('customer_to_another_store', 'customer_to_another_store_cash') OR (
            receiver_store_id   IS NOT NULL AND
            receiver_account_id IS NOT NULL AND
            payee_party_id      IS NULL AND
            payee_store_id      IS NULL
        )
    );

-- migrate:down

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_another_store;

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_another_store CHECK (
        chain_type != 'customer_to_another_store' OR (
            receiver_store_id   IS NOT NULL AND
            receiver_account_id IS NOT NULL AND
            payee_party_id      IS NULL AND
            payee_store_id      IS NULL
        )
    );

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_chain_type;

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_chain_type CHECK (
        chain_type IN (
            'customer_to_same_store_supplier',
            'customer_to_another_store',
            'customer_to_another_store_supplier'
        )
    );
