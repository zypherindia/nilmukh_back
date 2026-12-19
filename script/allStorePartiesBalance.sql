-- ============================================================
-- ALL STORE PARTIES BALANCE CHECK
-- ============================================================
-- Formula:
--   opening_balance
--   - stock_send transactions
--   - stock_receive transactions
--   + chain_settlement_legs (type = 'credit')
--   - chain_settlement_legs (type = 'debit')
-- ============================================================

SELECT
    p.id                                                AS party_id,
    p.store_id                                          AS in_store_id,
    s_me.name                                           AS in_store_name,
    p.associated_store_id                               AS linked_store_id,
    s_linked.name                                       AS linked_store_name,
    p.balance                                           AS current_balance,
    p.opening_balance                                   AS opening_balance,
    COALESCE(t_send.total,        0)                    AS stock_send_total,
    COALESCE(t_receive.total,     0)                    AS stock_receive_total,
    COALESCE(cs_inter.total,      0)                    AS chain_settlement_inter_net_total,
    (
        p.opening_balance
        - COALESCE(t_send.total,        0)
        + COALESCE(t_receive.total,     0)
        + COALESCE(cs_inter.total,      0)
    )                                                   AS calculated_balance,
    p.balance - (
        p.opening_balance
        - COALESCE(t_send.total,        0)
        + COALESCE(t_receive.total,     0)
        + COALESCE(cs_inter.total,      0)
    )                                                   AS difference
FROM parties p
LEFT JOIN stores s_me
    ON s_me.id = p.store_id
LEFT JOIN stores s_linked
    ON s_linked.id = p.associated_store_id
LEFT JOIN (
    SELECT party_id, SUM(total) AS total
    FROM transactions
    WHERE type = 'stock_send'
    GROUP BY party_id
) t_send ON t_send.party_id = p.id
LEFT JOIN (
    SELECT party_id, SUM(total) AS total
    FROM transactions
    WHERE type = 'stock_receive'
    GROUP BY party_id
) t_receive ON t_receive.party_id = p.id
LEFT JOIN (
    SELECT
        party_id,
        SUM(
            CASE
                WHEN type = 'credit' THEN amount
                WHEN type = 'debit' THEN -amount
                ELSE 0
            END
        ) AS total
    FROM chain_settlement_legs
    WHERE role IN ('inter_sender', 'inter_receiver')
    GROUP BY party_id
) cs_inter ON cs_inter.party_id = p.id
WHERE p.type = 'store'
ORDER BY p.store_id, p.associated_store_id, p.id;

