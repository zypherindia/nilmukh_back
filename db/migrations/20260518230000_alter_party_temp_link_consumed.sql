-- migrate:up
ALTER TABLE public.party_temp_link
ADD COLUMN is_consumed boolean DEFAULT false NOT NULL,
ADD COLUMN consumed_at timestamp with time zone,
ADD COLUMN status character varying(50) DEFAULT 'pending' NOT NULL;

-- migrate:down
ALTER TABLE public.party_temp_link
DROP COLUMN status,
DROP COLUMN consumed_at,
DROP COLUMN is_consumed;
