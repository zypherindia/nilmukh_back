-- migrate:up
UPDATE public.transactions t
SET bill_verify_mode = CASE
  WHEN t.bill_verify_photo_url IS NOT NULL THEN 'scanned'
  WHEN (
    SELECT COUNT(*)::int FROM public.transaction_items ti WHERE ti.transaction_id = t.id
  ) > 0
  AND (
    SELECT COUNT(*)::int FROM public.transaction_items ti
    WHERE ti.transaction_id = t.id AND ti.is_verified = TRUE
  ) = (
    SELECT COUNT(*)::int FROM public.transaction_items ti WHERE ti.transaction_id = t.id
  )
  AND t.bill_verify_photo_url IS NULL
  THEN 'direct'
  ELSE 'scanned'
END
WHERE t.bill_verified_at IS NOT NULL
  AND t.bill_verify_mode IS NULL
  AND t.type IN ('sale', 'purchase', 'sale_return', 'purchase_return')
  AND t.is_deleted = FALSE;

-- migrate:down
UPDATE public.transactions
SET bill_verify_mode = NULL
WHERE bill_verified_at IS NOT NULL
  AND bill_verify_mode IN ('scanned', 'direct');
