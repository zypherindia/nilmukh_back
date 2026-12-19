-- migrate:up
-- Rename chain_type value (drop checks first — UPDATE fails if new value is not in CHECK).
-- Version 20260601120100: was 20260601120000 but collided with party_analytics_permissions in schema_migrations.

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_store_account_supplier;

ALTER TABLE public.chain_settlements
    DROP CONSTRAINT IF EXISTS cc_cs_chain_type;

UPDATE public.chain_settlements
SET chain_type = 'store_account_to_another_store_account_supplier'
WHERE chain_type = 'store_account_to_store_account_supplier';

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
    DROP CONSTRAINT IF EXISTS cc_cs_chain_type;

UPDATE public.chain_settlements
SET chain_type = 'store_account_to_store_account_supplier'
WHERE chain_type = 'store_account_to_another_store_account_supplier';

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_chain_type CHECK (
        chain_type IN (
            'customer_to_same_store_supplier',
            'customer_to_another_store',
            'customer_to_another_store_supplier',
            'customer_to_another_store_cash',
            'store_account_to_store_account_supplier'
        )
    );

ALTER TABLE public.chain_settlements
    ADD CONSTRAINT cc_cs_store_account_supplier CHECK (
        chain_type != 'store_account_to_store_account_supplier' OR (
            receiver_store_id   IS NOT NULL AND
            receiver_account_id IS NOT NULL AND
            payee_party_id      IS NOT NULL AND
            payee_store_id      IS NOT NULL AND
            payee_store_id      = receiver_store_id AND
            payer_store_id      != receiver_store_id
        )
    );
