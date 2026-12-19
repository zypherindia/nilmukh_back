-- migrate:up

ALTER TABLE public.parties
  ADD COLUMN IF NOT EXISTS is_deleted boolean DEFAULT false NOT NULL;

ALTER TABLE public.parties
  DROP CONSTRAINT IF EXISTS cc_parties_priority_type;

ALTER TABLE public.parties
  ALTER COLUMN priority_type TYPE character varying(10)
  USING TRIM(priority_type::text);

ALTER TABLE public.parties
  ADD CONSTRAINT cc_parties_priority_type
  CHECK (priority_type IN ('a', 'b', 'c', 'none'));

-- migrate:down

ALTER TABLE public.parties
  DROP CONSTRAINT IF EXISTS cc_parties_priority_type;

UPDATE public.parties
SET priority_type = 'a'
WHERE priority_type = 'none';

ALTER TABLE public.parties
  ALTER COLUMN priority_type TYPE character(1)
  USING LEFT(priority_type, 1)::character(1);

ALTER TABLE public.parties
  ADD CONSTRAINT cc_parties_priority_type
  CHECK (priority_type IN ('a', 'b', 'c'));

ALTER TABLE public.parties
  DROP COLUMN IF EXISTS is_deleted;
