-- migrate:up
CREATE TABLE IF NOT EXISTS public.activity_audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    store_id uuid NOT NULL,
    reference_type character varying(50) NOT NULL,
    reference_id uuid,
    action character varying(30) NOT NULL,
    summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_by uuid,
    updated_by uuid
);

ALTER TABLE ONLY public.activity_audit_logs
    ADD CONSTRAINT activity_audit_logs_pkey PRIMARY KEY (id);

CREATE INDEX IF NOT EXISTS idx_activity_audit_logs_store_created_at
    ON public.activity_audit_logs USING btree (store_id, created_at);

CREATE INDEX IF NOT EXISTS idx_activity_audit_logs_store_reference
    ON public.activity_audit_logs USING btree (store_id, reference_type, reference_id);

-- migrate:down
DROP TABLE IF EXISTS public.activity_audit_logs;