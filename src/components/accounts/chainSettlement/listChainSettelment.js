const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { CHAIN_TYPES } = require('./chainTypes');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    chain_type: Joi.string().valid(...CHAIN_TYPES).optional(),
    status: Joi.string().valid('completed', 'reversed').optional(),
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id, chain_type, status, from, to, limit, offset } = req.customQuery;
  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'store.account');
    const fromDate = from ? new Date(from) : null;
    if (fromDate) fromDate.setHours(0, 0, 0, 0);

    const toDate = to ? new Date(to) : null;
    if (toDate) toDate.setHours(23, 59, 59, 999);

    let whereClause = ' WHERE (cs.payer_store_id = $store_id OR cs.receiver_store_id = $store_id OR cs.payee_store_id = $store_id) ';
    if (chain_type) whereClause += ' AND cs.chain_type = $chain_type ';
    if (status) whereClause += ' AND cs.status = $status ';
    if (fromDate) whereClause += ' AND cs.created_at >= $from ';
    if (toDate) whereClause += ' AND cs.created_at <= $to ';
    whereClause += ` AND NOT EXISTS (
      SELECT 1 FROM parties _dp
      WHERE _dp.is_deleted = true
        AND (_dp.id = cs.payer_party_id OR _dp.id = cs.payee_party_id)
    ) `;

    const settlements = await db.namedQueryAll(`
      SELECT
        cs.*,
        json_build_object(
          'id', payer.id,
          'name', payer.name,
          'type', payer.type,
          'balance', payer.balance
        ) AS payer_party,
        CASE WHEN payee.id IS NULL THEN NULL ELSE json_build_object(
          'id', payee.id,
          'name', payee.name,
          'type', payee.type,
          'balance', payee.balance
        ) END AS payee_party,
        CASE WHEN rs.id IS NULL THEN NULL ELSE json_build_object(
          'id', rs.id,
          'name', rs.name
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
        CASE WHEN ps.id IS NULL THEN NULL ELSE json_build_object(
          'id', ps.id,
          'name', ps.name,
          'address', ps.address,
          'phone_number', ps.phone_number
        ) END AS payer_store,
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
      ${whereClause}
      ORDER BY cs.created_at DESC, cs.id DESC
      LIMIT $limit OFFSET $offset
    `, { store_id, chain_type, status, from: fromDate, to: toDate, limit, offset });

    res.status(200).json(settlements);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
