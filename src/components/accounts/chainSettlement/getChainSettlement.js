const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    chain_settlement_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { chain_settlement_id } = req.params;
  const db = await Database.getConnection();

  try {
    const settlement = await db.queryOne(`
      SELECT
        cs.*,
        json_build_object(
          'id', payer.id,
          'name', payer.name,
          'type', payer.type,
          'store_id', payer.store_id,
          'balance', payer.balance
        ) AS payer_party,
        CASE WHEN payee.id IS NULL THEN NULL ELSE json_build_object(
          'id', payee.id,
          'name', payee.name,
          'type', payee.type,
          'store_id', payee.store_id,
          'balance', payee.balance
        ) END AS payee_party,
        CASE WHEN ps.id IS NULL THEN NULL ELSE json_build_object(
          'id', ps.id,
          'name', ps.name,
          'is_ecommarce', ps.is_ecommarce
        ) END AS payer_store,
        CASE WHEN rs.id IS NULL THEN NULL ELSE json_build_object(
          'id', rs.id,
          'name', rs.name,
          'is_ecommarce', rs.is_ecommarce
        ) END AS receiver_store,
        CASE WHEN payee_store.id IS NULL THEN NULL ELSE json_build_object(
          'id', payee_store.id,
          'name', payee_store.name
        ) END AS payee_store,
        CASE WHEN ra.id IS NULL THEN NULL ELSE json_build_object(
          'id', ra.id,
          'name', ra.name,
          'type', ra.type,
          'balance', ra.balance
        ) END AS receiver_account,
        (
          SELECT json_build_object(
            'id', a.id,
            'name', a.name,
            'type', a.type,
            'balance', a.balance
          )
          FROM account_transactions at
          JOIN accounts a ON a.id = at.account_id
          WHERE at.meta->>'chain_settlement_id' = cs.id::text AND at.meta->>'leg' = 'sender_account'
          LIMIT 1
        ) AS payer_account,
        CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object(
          'id', u.id,
          'name', u.name
        ) END AS created_by
      FROM chain_settlements cs
      LEFT JOIN parties payer ON payer.id = cs.payer_party_id
      LEFT JOIN parties payee ON payee.id = cs.payee_party_id
      LEFT JOIN stores ps ON ps.id = cs.payer_store_id
      LEFT JOIN stores rs ON rs.id = cs.receiver_store_id
      LEFT JOIN stores payee_store ON payee_store.id = cs.payee_store_id
      LEFT JOIN accounts ra ON ra.id = cs.receiver_account_id
      LEFT JOIN users u ON u.id = cs.created_by
      WHERE cs.id = $1
    `, [chain_settlement_id]);

    if (!settlement) throw new ServerError('NOT_FOUND', 'Chain settlement not found');

    const hasAccess = req.user.hasPermission(settlement.payer_store_id, 'store.account')
      || (settlement.receiver_store_id && req.user.hasPermission(settlement.receiver_store_id, 'store.account'))
      || (settlement.payee_store_id && req.user.hasPermission(settlement.payee_store_id, 'store.account'));

    if (!hasAccess) throw new ServerError('FORBIDDEN', 'You do not have permission to view this chain settlement');

    const legs = await db.queryAll(`
      SELECT
        csl.*,
        json_build_object(
          'id', p.id,
          'name', p.name,
          'type', p.type,
          'store_id', p.store_id
        ) AS party,
        json_build_object(
          'id', s.id,
          'name', s.name
        ) AS store
      FROM chain_settlement_legs csl
      LEFT JOIN parties p ON p.id = csl.party_id
      LEFT JOIN stores s ON s.id = csl.store_id
      WHERE csl.chain_settlement_id = $1
        AND NOT EXISTS (
          SELECT 1 FROM parties _dp
          WHERE _dp.id = csl.party_id AND _dp.is_deleted = true
        )
      ORDER BY csl.created_at ASC, csl.id ASC
    `, [chain_settlement_id]);

    const accountTransactions = await db.queryAll(`
      SELECT *
      FROM account_transactions
      WHERE meta->>'chain_settlement_id' = $1
      ORDER BY created_at ASC, id ASC
    `, [chain_settlement_id]);

    const accountTransaction = accountTransactions.length
      ? accountTransactions[accountTransactions.length - 1]
      : null;

    res.status(200).json({
      ...settlement,
      legs,
      account_transaction: accountTransaction || null,
      account_transactions: accountTransactions,
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
