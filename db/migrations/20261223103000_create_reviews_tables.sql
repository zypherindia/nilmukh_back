-- migrate:up

CREATE TABLE IF NOT EXISTS public.reviews (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  store_id uuid NOT NULL,
  order_id uuid NOT NULL,
  party_id uuid NOT NULL,
  product_id uuid NULL,
  order_item_id uuid NULL,
  rating smallint NOT NULL,
  title character varying(200) NULL,
  comment text NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT pk_reviews PRIMARY KEY (id),
  CONSTRAINT fk_reviews_store_id
    FOREIGN KEY (store_id) REFERENCES public.stores (id),
  CONSTRAINT fk_reviews_product_id
    FOREIGN KEY (product_id) REFERENCES public.products (id),
  CONSTRAINT ck_reviews_rating CHECK (rating >= 1 AND rating <= 5)
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.orders'::regclass
      AND c.contype IN ('p', 'u')
      AND array_length(c.conkey, 1) = 1
      AND a.attname = 'id'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_reviews_order_id'
  ) THEN
    ALTER TABLE public.reviews
      ADD CONSTRAINT fk_reviews_order_id
      FOREIGN KEY (order_id) REFERENCES public.orders (id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.parties'::regclass
      AND c.contype IN ('p', 'u')
      AND array_length(c.conkey, 1) = 1
      AND a.attname = 'id'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_reviews_party_id'
  ) THEN
    ALTER TABLE public.reviews
      ADD CONSTRAINT fk_reviews_party_id
      FOREIGN KEY (party_id) REFERENCES public.parties (id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.order_items'::regclass
      AND c.contype IN ('p', 'u')
      AND array_length(c.conkey, 1) = 1
      AND a.attname = 'id'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_reviews_order_item_id'
  ) THEN
    ALTER TABLE public.reviews
      ADD CONSTRAINT fk_reviews_order_item_id
      FOREIGN KEY (order_item_id) REFERENCES public.order_items (id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_order_overall
  ON public.reviews (order_id, party_id)
  WHERE product_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_order_product
  ON public.reviews (order_id, party_id, product_id)
  WHERE product_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reviews_product_created
  ON public.reviews (product_id, created_at DESC)
  WHERE product_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reviews_order_id
  ON public.reviews (order_id);

CREATE TABLE IF NOT EXISTS public.review_media (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  review_id uuid NOT NULL,
  media_type character varying(10) NOT NULL,
  file_key text NOT NULL,
  sort_order integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT pk_review_media PRIMARY KEY (id),
  CONSTRAINT fk_review_media_review_id
    FOREIGN KEY (review_id) REFERENCES public.reviews (id) ,
  CONSTRAINT ck_review_media_type CHECK (media_type IN ('image', 'video'))
);

CREATE INDEX IF NOT EXISTS idx_review_media_review_id
  ON public.review_media (review_id, sort_order ASC);

-- migrate:down

DROP INDEX IF EXISTS public.idx_review_media_review_id;
DROP TABLE IF EXISTS public.review_media;
DROP INDEX IF EXISTS public.idx_reviews_order_id;
DROP INDEX IF EXISTS public.idx_reviews_product_created;
DROP INDEX IF EXISTS public.uq_reviews_order_product;
DROP INDEX IF EXISTS public.uq_reviews_order_overall;
DROP TABLE IF EXISTS public.reviews;
