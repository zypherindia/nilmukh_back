-- migrate:up
CREATE TABLE IF NOT EXISTS public.angadiyas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    amount numeric(15,2) NOT NULL,
    payer_party_id uuid NOT NULL,
    sender_store_id uuid NOT NULL,
    receiver_store_id uuid NOT NULL,
    receive_date timestamp with time zone,
    remark text,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,

    CONSTRAINT pk_angadiyas
        PRIMARY KEY (id),
    CONSTRAINT fk_angadiyas_payer_party FOREIGN KEY (payer_party_id) REFERENCES public.parties(id),
    CONSTRAINT fk_angadiyas_sender_store FOREIGN KEY (sender_store_id) REFERENCES public.stores(id),
    CONSTRAINT fk_angadiyas_receiver_store FOREIGN KEY (receiver_store_id) REFERENCES public.stores(id),
    CONSTRAINT fk_angadiyas_created_by FOREIGN KEY (created_by) REFERENCES public.users(id),
    CONSTRAINT fk_angadiyas_updated_by FOREIGN KEY (updated_by) REFERENCES public.users(id)
);

-- migrate:down
DROP TABLE IF EXISTS public.angadiyas;
