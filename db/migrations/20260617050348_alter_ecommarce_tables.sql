-- migrate:up

ALTER TABLE public.product_categories
    ADD COLUMN IF NOT EXISTS seo_title character varying(255),
    ADD COLUMN IF NOT EXISTS seo_description text,
    ADD COLUMN IF NOT EXISTS slug character varying(255);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_categories_store_slug
    ON public.product_categories (store_id, slug)
    WHERE slug IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.product_category_images (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_category_id uuid NOT NULL,
    image text NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT pk_product_category_images PRIMARY KEY (id),
    CONSTRAINT fk_product_category_images_category_id
        FOREIGN KEY (product_category_id) REFERENCES public.product_categories (id) ,
    CONSTRAINT uq_product_category_images_image UNIQUE (image)
);

CREATE INDEX IF NOT EXISTS idx_product_category_images_category_id
    ON public.product_category_images (product_category_id);

-- products: storefront detail fields (evoliz_web Product + ProductDetailExtras)
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS product_title text,
    ADD COLUMN IF NOT EXISTS short_description text,
    ADD COLUMN IF NOT EXISTS long_description text,
    ADD COLUMN IF NOT EXISTS slug character varying(255),
    ADD COLUMN IF NOT EXISTS highlights jsonb DEFAULT '[]'::jsonb NOT NULL,
    ADD COLUMN IF NOT EXISTS specifications jsonb DEFAULT '[]'::jsonb NOT NULL,
    ADD COLUMN IF NOT EXISTS seo_title character varying(255),
    ADD COLUMN IF NOT EXISTS seo_description text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_products_slug
    ON public.products (slug)
    WHERE slug IS NOT NULL;

CREATE TYPE public.product_type AS ENUM (
    'men',
    'women',
    'kids'
);

ALTER TABLE public.product_categories
    ADD COLUMN IF NOT EXISTS product_type public.product_type;

CREATE TABLE IF NOT EXISTS public.customer_addresses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    party_id uuid NOT NULL,
    full_name character varying(255),
    mobile character varying(20),
    house_no VARCHAR(255),
    office_name VARCHAR(255),
    landmark VARCHAR(255),
    address_line_1 text,
    address_line_2 text,
    city character varying(100),
    state character varying(100),
    country character varying(100),
    pincode character varying(20),
    is_default boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT pk_customer_addresses PRIMARY KEY (id),
    CONSTRAINT fk_customer_addresses_party_id
        FOREIGN KEY (party_id) REFERENCES public.parties (id)
);

CREATE INDEX IF NOT EXISTS idx_customer_addresses_party_id
    ON public.customer_addresses (party_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_addresses_party_default
    ON public.customer_addresses (party_id)
    WHERE is_default = true;


-- migrate:down

DROP TABLE IF EXISTS public.customer_addresses;
DROP TABLE IF EXISTS public.product_category_images;

DROP INDEX IF EXISTS public.uq_products_slug;

ALTER TABLE public.product_categories
    DROP COLUMN IF EXISTS product_type;

DROP TYPE IF EXISTS public.product_type;

ALTER TABLE public.products
    DROP COLUMN IF EXISTS product_title,
    DROP COLUMN IF EXISTS seo_description,
    DROP COLUMN IF EXISTS seo_title,
    DROP COLUMN IF EXISTS specifications,
    DROP COLUMN IF EXISTS highlights,
    DROP COLUMN IF EXISTS slug,
    DROP COLUMN IF EXISTS long_description,
    DROP COLUMN IF EXISTS short_description;

DROP INDEX IF EXISTS public.uq_product_categories_store_slug;

ALTER TABLE public.product_categories
    DROP COLUMN IF EXISTS slug,
    DROP COLUMN IF EXISTS seo_description,
    DROP COLUMN IF EXISTS seo_title;
