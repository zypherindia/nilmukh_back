-- migrate:up

ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS is_approved boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS is_deleted boolean DEFAULT false NOT NULL;

ALTER TABLE public.review_media
  ADD COLUMN IF NOT EXISTS file_size bigint NULL,
  ADD COLUMN IF NOT EXISTS mime_type character varying(100) NULL,
  ADD COLUMN IF NOT EXISTS duration_seconds numeric(8,2) NULL;

CREATE INDEX IF NOT EXISTS idx_reviews_store_approved_created
  ON public.reviews (store_id, created_at DESC)
  WHERE is_approved = true AND is_deleted = false;

-- migrate:down

DROP INDEX IF EXISTS public.idx_reviews_store_approved_created;

ALTER TABLE public.review_media
  DROP COLUMN IF EXISTS duration_seconds,
  DROP COLUMN IF EXISTS mime_type,
  DROP COLUMN IF EXISTS file_size;

ALTER TABLE public.reviews
  DROP COLUMN IF EXISTS is_deleted,
  DROP COLUMN IF EXISTS is_approved;
