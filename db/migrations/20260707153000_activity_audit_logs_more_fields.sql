-- migrate:up
ALTER TABLE public.activity_audit_logs
  ADD COLUMN IF NOT EXISTS reference_label character varying(255),
  ADD COLUMN IF NOT EXISTS meta jsonb DEFAULT '{}'::jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS old_data jsonb,
  ADD COLUMN IF NOT EXISTS new_data jsonb,
  ADD COLUMN IF NOT EXISTS ip inet,
  ADD COLUMN IF NOT EXISTS user_agent text;

CREATE INDEX IF NOT EXISTS idx_activity_audit_logs_store_ref_label
  ON public.activity_audit_logs USING btree (store_id, reference_type, reference_label);

-- migrate:down
ALTER TABLE public.activity_audit_logs
  DROP COLUMN IF EXISTS reference_label,
  DROP COLUMN IF EXISTS meta,
  DROP COLUMN IF EXISTS old_data,
  DROP COLUMN IF EXISTS new_data,
  DROP COLUMN IF EXISTS ip,
  DROP COLUMN IF EXISTS user_agent;

