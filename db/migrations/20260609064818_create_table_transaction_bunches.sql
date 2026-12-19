-- migrate:up
CREATE TABLE public.transaction_bunches (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id            uuid NOT NULL,
    party_id            uuid NOT NULL,
    date_from           timestamptz NOT NULL,
    date_to             timestamptz NOT NULL,
    opening_balance     numeric(12, 2) NOT NULL DEFAULT 0,
    closing_balance     numeric(12, 2) NOT NULL DEFAULT 0,
    total_credit        numeric(12, 2) NOT NULL DEFAULT 0,
    total_debit         numeric(12, 2) NOT NULL DEFAULT 0,
    is_clear            boolean NOT NULL DEFAULT false,
    remark              text,
    created_by          uuid,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_transaction_bunches_store_id
        FOREIGN KEY (store_id) REFERENCES public.stores(id),
    CONSTRAINT fk_transaction_bunches_party_id
        FOREIGN KEY (party_id) REFERENCES public.parties(id),
    CONSTRAINT fk_transaction_bunches_created_by
        FOREIGN KEY (created_by) REFERENCES public.users(id)
);

CREATE INDEX idx_transaction_bunches_party_id ON public.transaction_bunches(party_id);
CREATE INDEX idx_transaction_bunches_store_id ON public.transaction_bunches(store_id);

ALTER TABLE public.account_transactions
    ADD COLUMN IF NOT EXISTS transaction_bunch_id uuid,
    ADD COLUMN IF NOT EXISTS is_transaction_bunch boolean NOT NULL DEFAULT false;

ALTER TABLE public.transactions
    ADD COLUMN IF NOT EXISTS transaction_bunch_id uuid,
    ADD COLUMN IF NOT EXISTS is_transaction_bunch boolean NOT NULL DEFAULT false;

ALTER TABLE public.chain_settlement_legs
    ADD COLUMN IF NOT EXISTS transaction_bunch_id uuid,
    ADD COLUMN IF NOT EXISTS is_transaction_bunch boolean NOT NULL DEFAULT false;

ALTER TABLE public.account_transactions
    ADD CONSTRAINT fk_account_transactions_transaction_bunch_id
        FOREIGN KEY (transaction_bunch_id) REFERENCES public.transaction_bunches(id);

ALTER TABLE public.transactions
    ADD CONSTRAINT fk_transactions_transaction_bunch_id
        FOREIGN KEY (transaction_bunch_id) REFERENCES public.transaction_bunches(id);

ALTER TABLE public.chain_settlement_legs
    ADD CONSTRAINT fk_chain_settlement_legs_transaction_bunch_id
        FOREIGN KEY (transaction_bunch_id) REFERENCES public.transaction_bunches(id);

CREATE INDEX idx_account_transactions_bunch_id ON public.account_transactions(transaction_bunch_id);
CREATE INDEX idx_transactions_bunch_id ON public.transactions(transaction_bunch_id);
CREATE INDEX idx_chain_settlement_legs_bunch_id ON public.chain_settlement_legs(transaction_bunch_id);

-- migrate:down
ALTER TABLE public.chain_settlement_legs
    DROP CONSTRAINT IF EXISTS fk_chain_settlement_legs_transaction_bunch_id;
ALTER TABLE public.transactions
    DROP CONSTRAINT IF EXISTS fk_transactions_transaction_bunch_id;
ALTER TABLE public.account_transactions
    DROP CONSTRAINT IF EXISTS fk_account_transactions_transaction_bunch_id;

DROP INDEX IF EXISTS public.idx_chain_settlement_legs_bunch_id;
DROP INDEX IF EXISTS public.idx_transactions_bunch_id;
DROP INDEX IF EXISTS public.idx_account_transactions_bunch_id;

ALTER TABLE public.chain_settlement_legs
    DROP COLUMN IF EXISTS is_transaction_bunch,
    DROP COLUMN IF EXISTS transaction_bunch_id;

ALTER TABLE public.transactions
    DROP COLUMN IF EXISTS is_transaction_bunch,
    DROP COLUMN IF EXISTS transaction_bunch_id;

ALTER TABLE public.account_transactions
    DROP COLUMN IF EXISTS is_transaction_bunch,
    DROP COLUMN IF EXISTS transaction_bunch_id;

DROP INDEX IF EXISTS public.idx_transaction_bunches_store_id;
DROP INDEX IF EXISTS public.idx_transaction_bunches_party_id;
DROP TABLE IF EXISTS public.transaction_bunches;
