-- migrate:up

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS whatsapp_notify boolean NOT NULL DEFAULT true;

ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS activity_whatsapp_notify boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.whatsapp_activity_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    store_id uuid NOT NULL,
    actor_user_id uuid,
    recipient_user_id uuid,
    recipient_phone character varying(15),
    module character varying(50) NOT NULL,
    action character varying(20) NOT NULL,
    entity_id uuid,
    message text,
    status character varying(20) NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,

    CONSTRAINT pk_whatsapp_activity_log PRIMARY KEY (id),

    CONSTRAINT fk_wal_store_id FOREIGN KEY (store_id)
        REFERENCES public.stores(id),

    CONSTRAINT fk_wal_actor_user_id FOREIGN KEY (actor_user_id)
        REFERENCES public.users(id),

    CONSTRAINT fk_wal_recipient_user_id FOREIGN KEY (recipient_user_id)
        REFERENCES public.users(id),

    CONSTRAINT cc_wal_action CHECK (
        action IN ('create', 'update', 'delete')
    ),

    CONSTRAINT cc_wal_status CHECK (
        status IN ('sent', 'failed', 'skipped')
    )
);

CREATE INDEX IF NOT EXISTS idx_wal_store_id
    ON public.whatsapp_activity_log (store_id);

CREATE INDEX IF NOT EXISTS idx_wal_created_at
    ON public.whatsapp_activity_log (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_wal_store_module_entity
    ON public.whatsapp_activity_log (store_id, module, entity_id);

-- migrate:down

DROP TABLE IF EXISTS public.whatsapp_activity_log;

ALTER TABLE public.stores
  DROP COLUMN IF EXISTS activity_whatsapp_notify;

ALTER TABLE public.users
  DROP COLUMN IF EXISTS whatsapp_notify;
