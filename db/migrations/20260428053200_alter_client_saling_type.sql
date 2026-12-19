-- migrate:up
ALTER TABLE public.parties
    ADD COLUMN IF NOT EXISTS deal_type character varying(50);

UPDATE public.parties
SET deal_type = CASE
    WHEN type = 'customer' THEN 'wholes_seller'
    ELSE 'supplier'
END
WHERE deal_type IS NULL;

ALTER TABLE public.parties
    ALTER COLUMN deal_type SET NOT NULL;

CREATE OR REPLACE FUNCTION public.set_parties_deal_type_default()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.deal_type IS NULL THEN
        NEW.deal_type := CASE
            WHEN NEW.type = 'customer' THEN 'wholes_seller'
            ELSE 'supplier'
        END;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_set_parties_deal_type_default ON public.parties;
CREATE TRIGGER trg_set_parties_deal_type_default
BEFORE INSERT OR UPDATE ON public.parties
FOR EACH ROW
EXECUTE FUNCTION public.set_parties_deal_type_default();

ALTER TABLE public.parties
    DROP CONSTRAINT IF EXISTS cc_parties_deal_type;

ALTER TABLE public.parties
    ADD CONSTRAINT cc_parties_deal_type CHECK (
        (
            type = 'customer'
            AND deal_type IN ('wholes_seller', 'retailer', 'reseller')
        )
        OR (
            type IN ('supplier', 'store')
            AND deal_type = 'supplier'
        )
    );

-- migrate:down
ALTER TABLE public.parties
    DROP CONSTRAINT IF EXISTS cc_parties_deal_type;

DROP TRIGGER IF EXISTS trg_set_parties_deal_type_default ON public.parties;

DROP FUNCTION IF EXISTS public.set_parties_deal_type_default();

ALTER TABLE public.parties
    DROP COLUMN IF EXISTS deal_type;

