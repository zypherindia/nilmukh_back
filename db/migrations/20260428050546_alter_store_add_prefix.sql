-- migrate:up
ALTER TABLE public.stores
ADD COLUMN prefix character varying(10);

-- migrate:down
ALTER TABLE public.stores
DROP COLUMN prefix;


