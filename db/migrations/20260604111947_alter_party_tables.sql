-- migrate:up
ALTER TABLE public.parties ADD COLUMN link_otp_number character varying(255);

-- migrate:down
ALTER TABLE public.parties DROP COLUMN link_otp_number;
