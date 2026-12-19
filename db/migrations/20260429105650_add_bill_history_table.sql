-- migrate:up

CREATE TABLE IF NOT EXISTS public.transaction_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL,
  old_data JSONB,
  new_data JSONB,
  created_by UUID NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_transaction_history_bill_id FOREIGN KEY (bill_id) REFERENCES public.transactions(id),
  CONSTRAINT fk_transaction_history_created_by FOREIGN KEY (created_by) REFERENCES public.users(id)
);

-- migrate:down

DROP TABLE IF EXISTS public.transaction_history;
