-- ============================================================
-- ALL CUSTOMERS BALANCE CHECK
-- ============================================================
-- Formula:
--   opening_balance
--   - sale transactions
--   + sale_return transactions
--   + account_transactions (credit, party_payment)
--   - account_transactions (debit, party_payment)
--   + chain_settlement_legs (role = 'payer')
-- ============================================================

SELECT
    p.id                                                AS party_id,
    p.name,
    p.phone_number,
    p.store_id,
    p.balance                                           AS current_balance,
    p.opening_balance                                   AS opening_balance,
    COALESCE(t_sale.total,        0)                    AS sale_total,
    COALESCE(t_sale_ret.total,    0)                    AS sale_return_total,
    COALESCE(at_credit.total,     0)                    AS account_paid_by_customer,
    COALESCE(at_debit.total,      0)                    AS account_refund_to_customer,
    COALESCE(cs_payer.total,      0)                    AS chain_settlement_paid,
    (
        p.opening_balance
        - COALESCE(t_sale.total,        0)
        + COALESCE(t_sale_ret.total,    0)
        + COALESCE(at_credit.total,     0)
        - COALESCE(at_debit.total,      0)
        + COALESCE(cs_payer.total,      0)
    )                                                   AS calculated_balance,
    p.balance - (
        p.opening_balance
        - COALESCE(t_sale.total,        0)
        + COALESCE(t_sale_ret.total,    0)
        + COALESCE(at_credit.total,     0)
        - COALESCE(at_debit.total,      0)
        + COALESCE(cs_payer.total,      0)
    )                                                   AS difference
FROM parties p
LEFT JOIN (
    SELECT party_id, SUM(total) AS total
    FROM transactions
    WHERE type = 'sale'
    GROUP BY party_id
) t_sale ON t_sale.party_id = p.id
LEFT JOIN (
    SELECT party_id, SUM(total) AS total
    FROM transactions
    WHERE type = 'sale_return'
    GROUP BY party_id
) t_sale_ret ON t_sale_ret.party_id = p.id
LEFT JOIN (
    SELECT associated_party_id, SUM(amount) AS total
    FROM account_transactions
    WHERE type = 'credit'
      AND category = 'party_payment'
      AND associated_party_id IS NOT NULL
    GROUP BY associated_party_id
) at_credit ON at_credit.associated_party_id = p.id
LEFT JOIN (
    SELECT associated_party_id, SUM(amount) AS total
    FROM account_transactions
    WHERE type = 'debit'
      AND category = 'party_payment'
      AND associated_party_id IS NOT NULL
    GROUP BY associated_party_id
) at_debit ON at_debit.associated_party_id = p.id
LEFT JOIN (
    SELECT party_id, SUM(amount) AS total
    FROM chain_settlement_legs
    WHERE role = 'payer'
    GROUP BY party_id
) cs_payer ON cs_payer.party_id = p.id
WHERE p.type = 'customer'
ORDER BY p.store_id, p.name, p.id;

