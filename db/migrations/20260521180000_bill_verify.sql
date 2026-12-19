-- migrate:up
ALTER TABLE public.transaction_items
ADD COLUMN IF NOT EXISTS is_verified boolean DEFAULT false NOT NULL;

ALTER TABLE public.transactions
ADD COLUMN IF NOT EXISTS bill_verified_at timestamp with time zone,
ADD COLUMN IF NOT EXISTS bill_verified_by uuid REFERENCES public.users(id);

-- migrate:down
ALTER TABLE public.transactions DROP COLUMN IF EXISTS bill_verified_by;
ALTER TABLE public.transactions DROP COLUMN IF EXISTS bill_verified_at;
ALTER TABLE public.transaction_items DROP COLUMN IF EXISTS is_verified;
