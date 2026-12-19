-- migrate:up
ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS cc_transactions_type;

ALTER TABLE public.transactions
  ADD CONSTRAINT cc_transactions_type
  CHECK (
    (type)::text = ANY (
      ARRAY[
        ('sale'::character varying)::text,
        ('sale_order'::character varying)::text,
        ('sale_return'::character varying)::text,
        ('purchase'::character varying)::text,
        ('purchase_return'::character varying)::text,
        ('stock_send'::character varying)::text,
        ('stock_receive'::character varying)::text
      ]
    )
  );

-- migrate:down
ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS cc_transactions_type;

ALTER TABLE public.transactions
  ADD CONSTRAINT cc_transactions_type
  CHECK (
    (type)::text = ANY (
      ARRAY[
        ('sale'::character varying)::text,
        ('sale_return'::character varying)::text,
        ('purchase'::character varying)::text,
        ('purchase_return'::character varying)::text,
        ('stock_send'::character varying)::text,
        ('stock_receive'::character varying)::text
      ]
    )
  );

