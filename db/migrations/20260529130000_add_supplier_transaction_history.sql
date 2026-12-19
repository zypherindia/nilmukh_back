-- migrate:up
CREATE TABLE IF NOT EXISTS public.supplier_transaction_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_transaction_id UUID NOT NULL,
  old_data JSONB,
  new_data JSONB,
  created_by UUID NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_supplier_transaction_history_supplier_transaction_id
    FOREIGN KEY (supplier_transaction_id) REFERENCES public.supplier_transactions(id),
  CONSTRAINT fk_supplier_transaction_history_created_by
    FOREIGN KEY (created_by) REFERENCES public.users(id)
);

CREATE INDEX IF NOT EXISTS idx_supplier_transaction_history_supplier_transaction_id
  ON public.supplier_transaction_history (supplier_transaction_id);

CREATE INDEX IF NOT EXISTS idx_supplier_transaction_history_created_at
  ON public.supplier_transaction_history (created_at DESC);

-- migrate:down
DROP TABLE IF EXISTS public.supplier_transaction_history;
