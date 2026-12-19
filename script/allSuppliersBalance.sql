-- ============================================================
-- ALL SUPPLIERS BALANCE CHECK
-- ============================================================
-- Formula:
--   opening_balance
--   + purchase transactions
--   - purchase_return transactions
--   - account_transactions (debit, party_payment)
--   + account_transactions (credit, party_payment)
--   - chain_settlement_legs (role = 'payee')
-- ============================================================

SELECT
    p.id                                                AS party_id,
    p.name,
    p.phone_number,
    p.store_id,
    p.balance                                           AS current_balance,
    p.opening_balance                                   AS opening_balance,
    COALESCE(t_purchase.total,    0)                    AS purchase_total,
    COALESCE(t_pur_ret.total,     0)                    AS purchase_return_total,
    COALESCE(at_debit.total,      0)                    AS account_paid_to_supplier,
    COALESCE(at_credit.total,     0)                    AS account_refund_from_supplier,
    COALESCE(cs_payee.total,      0)                    AS chain_settlement_settled,
    (
        p.opening_balance
        + COALESCE(t_purchase.total,    0)
        - COALESCE(t_pur_ret.total,     0)
        - COALESCE(at_debit.total,      0)
        + COALESCE(at_credit.total,     0)
        - COALESCE(cs_payee.total,      0)
    )                                                   AS calculated_balance,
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
ORDER BY p.store_id, p.name, p.id;

