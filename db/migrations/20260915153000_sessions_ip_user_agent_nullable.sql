-- migrate:up
ALTER TABLE public.sessions
  ALTER COLUMN ip_address DROP NOT NULL,
  ALTER COLUMN user_agent DROP NOT NULL,
  ALTER COLUMN ip_address TYPE text,
  ALTER COLUMN user_agent TYPE text;

-- migrate:down
UPDATE public.sessions
SET ip_address = LEFT(COALESCE(ip_address, ''), 255);

UPDATE public.sessions
SET user_agent = LEFT(COALESCE(user_agent, ''), 255);

ALTER TABLE public.sessions
  ALTER COLUMN ip_address TYPE character varying(255),
  ALTER COLUMN user_agent TYPE character varying(255),
  ALTER COLUMN ip_address SET NOT NULL,
  ALTER COLUMN user_agent SET NOT NULL;
