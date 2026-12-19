-- migrate:up
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS bill_verify_photo_url text;

-- migrate:down
ALTER TABLE public.transactions
  DROP COLUMN IF EXISTS bill_verify_photo_url;
