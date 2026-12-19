-- migrate:up

CREATE SEQUENCE public.chain_settlements_serial_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.chain_settlements (
    id                  uuid DEFAULT gen_random_uuid() NOT NULL,
    serial_number       integer DEFAULT nextval('public.chain_settlements_serial_number_seq') NOT NULL,
    amount              numeric(12,2) NOT NULL,

    chain_type          character varying(60) NOT NULL,
    -- 'customer_to_same_store_supplier'     → 2 legs (customer → supplier, same store, no account)
    -- 'customer_to_another_store'           → 3 legs + 1 account txn (customer → store-1 → store-2 account)
    -- 'customer_to_another_store_supplier'  → 4 legs (customer → store-1 → store-2 → supplier, no account)

    remark              text,
    status              character varying(20) DEFAULT 'completed' NOT NULL,
    created_by          uuid NOT NULL,
    created_at          timestamp with time zone DEFAULT now() NOT NULL,

    -- PAYER: always required
    payer_party_id      uuid NOT NULL,
    payer_store_id      uuid NOT NULL,

    -- INTER-STORE: null for customer_to_same_store_supplier
    receiver_store_id   uuid NULL,

    -- RECEIVER ACCOUNT: only for customer_to_another_store
    receiver_account_id uuid NULL,

    -- PAYEE: null for customer_to_another_store
    payee_party_id      uuid NULL,
    payee_store_id      uuid NULL,

    CONSTRAINT pk_chain_settlements
        PRIMARY KEY (id),

    CONSTRAINT uk_chain_settlements_serial_number
        UNIQUE (serial_number),

    CONSTRAINT cc_cs_chain_type CHECK (
        chain_type IN (
            'customer_to_same_store_supplier',
            'customer_to_another_store',
            'customer_to_another_store_supplier'
        )
    ),

    CONSTRAINT cc_cs_status CHECK (
        status IN ('completed', 'reversed')
    ),

    -- customer_to_same_store_supplier:
    --   no inter-store, no account, payee required and must be in same store as payer
    CONSTRAINT cc_cs_same_store_supplier CHECK (
        chain_type != 'customer_to_same_store_supplier' OR (
            receiver_store_id   IS NULL AND
            receiver_account_id IS NULL AND
            payee_party_id      IS NOT NULL AND
            payee_store_id      IS NOT NULL AND
            payee_store_id      = payer_store_id
        )
    ),

    -- customer_to_another_store:
    --   receiver store + account required, no payee
    CONSTRAINT cc_cs_another_store CHECK (
        chain_type != 'customer_to_another_store' OR (
            receiver_store_id   IS NOT NULL AND
            receiver_account_id IS NOT NULL AND
            payee_party_id      IS NULL AND
            payee_store_id      IS NULL
        )
    ),

    -- customer_to_another_store_supplier:
    --   receiver store + payee required, no account
    CONSTRAINT cc_cs_another_store_supplier CHECK (
        chain_type != 'customer_to_another_store_supplier' OR (
            receiver_store_id   IS NOT NULL AND
            receiver_account_id IS NULL AND
            payee_party_id      IS NOT NULL AND
            payee_store_id      IS NOT NULL
        )
    ),

    CONSTRAINT fk_cs_payer_party
        FOREIGN KEY (payer_party_id)      REFERENCES public.parties(id),
    CONSTRAINT fk_cs_payer_store
        FOREIGN KEY (payer_store_id)      REFERENCES public.stores(id),
    CONSTRAINT fk_cs_receiver_store
        FOREIGN KEY (receiver_store_id)   REFERENCES public.stores(id),
    CONSTRAINT fk_cs_receiver_account
        FOREIGN KEY (receiver_account_id) REFERENCES public.accounts(id),
    CONSTRAINT fk_cs_payee_party
        FOREIGN KEY (payee_party_id)      REFERENCES public.parties(id),
    CONSTRAINT fk_cs_payee_store
        FOREIGN KEY (payee_store_id)      REFERENCES public.stores(id),
    CONSTRAINT fk_cs_created_by
        FOREIGN KEY (created_by)          REFERENCES public.users(id)
);


CREATE TABLE public.chain_settlement_legs (
    id                  uuid DEFAULT gen_random_uuid() NOT NULL,
    chain_settlement_id uuid NOT NULL,
    store_id            uuid NOT NULL,
    party_id            uuid NOT NULL,
    amount              numeric(12,2) NOT NULL,
    type                character varying(10) NOT NULL,
    -- 'credit' → balance reduced (customer paid, inter_sender cleared)
    -- 'debit'  → balance reduced (payee received, inter_receiver cleared)
    role                character varying(20) NOT NULL,
    -- 'payer'          → customer,          store-1,  credit
    -- 'inter_sender'   → store-2's party,   store-1,  credit
    -- 'inter_receiver' → store-1's party,   store-2,  debit
    -- 'payee'          → supplier,          store-2,  debit
    created_at          timestamp with time zone DEFAULT now() NOT NULL,

    CONSTRAINT pk_chain_settlement_legs
        PRIMARY KEY (id),

    CONSTRAINT cc_csl_type CHECK (
        type IN ('debit', 'credit')
    ),

    CONSTRAINT cc_csl_role CHECK (
        role IN ('payer', 'inter_sender', 'inter_receiver', 'payee')
    ),

    CONSTRAINT fk_csl_chain_settlement
        FOREIGN KEY (chain_settlement_id) REFERENCES public.chain_settlements(id),
    CONSTRAINT fk_csl_store
        FOREIGN KEY (store_id)            REFERENCES public.stores(id),
    CONSTRAINT fk_csl_party
        FOREIGN KEY (party_id)            REFERENCES public.parties(id)
);

CREATE INDEX idx_chain_settlements_payer_party_id
    ON public.chain_settlements(payer_party_id);

CREATE INDEX idx_chain_settlements_payer_store_id
    ON public.chain_settlements(payer_store_id);

CREATE INDEX idx_chain_settlements_receiver_store_id
    ON public.chain_settlements(receiver_store_id);

CREATE INDEX idx_chain_settlements_payee_party_id
    ON public.chain_settlements(payee_party_id);

CREATE INDEX idx_chain_settlement_legs_chain_settlement_id
    ON public.chain_settlement_legs(chain_settlement_id);

CREATE INDEX idx_chain_settlement_legs_party_id
    ON public.chain_settlement_legs(party_id);

CREATE INDEX idx_chain_settlement_legs_store_id
    ON public.chain_settlement_legs(store_id);


-- migrate:down

DROP INDEX IF EXISTS public.idx_chain_settlement_legs_store_id;
DROP INDEX IF EXISTS public.idx_chain_settlement_legs_party_id;
DROP INDEX IF EXISTS public.idx_chain_settlement_legs_chain_settlement_id;
DROP INDEX IF EXISTS public.idx_chain_settlements_payee_party_id;
DROP INDEX IF EXISTS public.idx_chain_settlements_receiver_store_id;
DROP INDEX IF EXISTS public.idx_chain_settlements_payer_store_id;
DROP INDEX IF EXISTS public.idx_chain_settlements_payer_party_id;

DROP TABLE IF EXISTS public.chain_settlement_legs;
DROP TABLE IF EXISTS public.chain_settlements;

DROP SEQUENCE IF EXISTS public.chain_settlements_serial_number_seq;
