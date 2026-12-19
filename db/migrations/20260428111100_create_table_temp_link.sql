-- migrate:up
CREATE TABLE public.party_temp_link (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    party_id uuid NOT NULL,
    token character varying(255) NOT NULL,
    time_limit_minutes integer NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT party_temp_link_pkey PRIMARY KEY (id),
    CONSTRAINT party_temp_link_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id),
    CONSTRAINT party_temp_link_token_key UNIQUE (token)
);

CREATE TABLE public.party_temp_link_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    party_temp_link_id uuid NOT NULL,
    product_id uuid NOT NULL,
    rate numeric(12,2) NOT NULL,
    requirement text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT party_temp_link_items_pkey PRIMARY KEY (id),
    CONSTRAINT party_temp_link_items_party_temp_link_id_fkey FOREIGN KEY (party_temp_link_id) REFERENCES public.party_temp_link(id) ON DELETE CASCADE,
    CONSTRAINT party_temp_link_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id)
);

-- migrate:down
DROP TABLE IF EXISTS public.party_temp_link_items;
DROP TABLE IF EXISTS public.party_temp_link;

