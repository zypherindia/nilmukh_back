-- ============================================================
-- SUPPLIER BALANCE CHECK
-- ============================================================
-- Formula:
--   opening_balance
--   + purchase transactions           ← we owe supplier more
--   - purchase_return transactions    ← we owe supplier less
--   - account_transactions (debit, party_payment)  ← we paid supplier
--   + account_transactions (credit, party_payment) ← supplier refunded us
--   - chain_settlement_legs (role = 'payee')       ← settled via chain
-- ============================================================


-- ============================================================
-- QUERY 1: SINGLE SUPPLIER BY PARTY ID
-- Replace <PARTY_ID> with actual uuid
-- ============================================================

SELECT
    p.id                                                AS party_id,
    p.name,
    p.phone_number,
    p.store_id,

    -- stored balance
    p.balance                                           AS current_balance,

    -- every factor
    p.opening_balance                                   AS opening_balance,
    COALESCE(t_purchase.total,    0)                    AS purchase_total,
    COALESCE(t_pur_ret.total,     0)                    AS purchase_return_total,
    COALESCE(at_debit.total,      0)                    AS account_paid_to_supplier,
    COALESCE(at_credit.total,     0)                    AS account_refund_from_supplier,
    COALESCE(cs_payee.total,      0)                    AS chain_settlement_settled,

    -- what balance SHOULD be
    (
        p.opening_balance
        + COALESCE(t_purchase.total,    0)
        - COALESCE(t_pur_ret.total,     0)
        - COALESCE(at_debit.total,      0)
        + COALESCE(at_credit.total,     0)
        - COALESCE(cs_payee.total,      0)
    )                                                   AS calculated_balance,

    -- difference: 0 = correct, non-zero = mismatch
    p.balance - (
        p.opening_balance
        + COALESCE(t_purchase.total,    0)
        - COALESCE(t_pur_ret.total,     0)
        - COALESCE(at_debit.total,      0)
        + COALESCE(at_credit.total,     0)
        - COALESCE(cs_payee.total,      0)
    )                                                   AS difference

FROM parties p

LEFT JOIN (
    SELECT party_id, SUM(total) AS total
    FROM transactions
    WHERE type = 'purchase'
    GROUP BY party_id
) t_purchase ON t_purchase.party_id = p.id

LEFT JOIN (
    SELECT party_id, SUM(total) AS total
    FROM transactions
    WHERE type = 'purchase_return'
    GROUP BY party_id
) t_pur_ret ON t_pur_ret.party_id = p.id

LEFT JOIN (
    SELECT associated_party_id, SUM(amount) AS total
    FROM account_transactions
    WHERE type = 'debit'
      AND category = 'party_payment'
      AND associated_party_id IS NOT NULL
    GROUP BY associated_party_id
) at_debit ON at_debit.associated_party_id = p.id

LEFT JOIN (
    SELECT associated_party_id, SUM(amount) AS total
    FROM account_transactions
    WHERE type = 'credit'
      AND category = 'party_payment'
      AND associated_party_id IS NOT NULL
    GROUP BY associated_party_id
) at_credit ON at_credit.associated_party_id = p.id

LEFT JOIN (
    SELECT party_id, SUM(amount) AS total
    FROM chain_settlement_legs
    WHERE role = 'payee'
    GROUP BY party_id
) cs_payee ON cs_payee.party_id = p.id

WHERE p.type = 'supplier'
  AND p.id = '<PARTY_ID>';  -- ← replace with actual party uuid

