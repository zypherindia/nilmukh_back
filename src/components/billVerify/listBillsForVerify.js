const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { BILL_VERIFY_TYPES } = require('./billVerify.service');
const { excludeDeletedParty } = require('@/utils/partyActive');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
    search: Joi.string().max(200).allow('', null),
    status: Joi.string().valid('pending', 'verified', 'all').default('pending'),
    type: Joi.string().valid('sale', 'sale_return', 'purchase', 'purchase_return', 'all').default('all'),
    sort_type: Joi.string().valid('asc', 'desc').allow(null, '').optional(),
    party_id: Schema.uuid().optional(),
    sort_party: Joi.string().valid('asc', 'desc').allow(null, '').optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const { limit, offset, search, status, type, sort_type, party_id, sort_party } = req.customQuery;

  req.user.permissionCheck(store_id, 'bill.verify.read');

  const db = await Database.getConnection();
  const pm = Database.parameter();

  try {
    let where = `
      t.store_id = ${pm.i(store_id)}
      AND t.is_deleted = FALSE
      AND t.type IN (${BILL_VERIFY_TYPES.map((type) => pm.i(type)).join(', ')})
    `;

    if (status === 'pending') where += ' AND t.bill_verified_at IS NULL';
    if (status === 'verified') where += ' AND t.bill_verified_at IS NOT NULL';
    if (type && type !== 'all') where += ` AND t.type = ${pm.i(type)}`;
    if (party_id) where += ` AND t.party_id = ${pm.i(party_id)}`;
    where += excludeDeletedParty('t.party_id');

    if (search) {
      where += ` AND (
        t.transaction_number::text ILIKE ${pm.i(`%${search}%`)}
        OR p.name ILIKE ${pm.i(`%${search}%`)}
      )`;
    }

    let orderBy = 'ORDER BY t.date DESC, t.transaction_number DESC';
    if (sort_party === 'asc') {
      orderBy = 'ORDER BY p.name ASC, t.date DESC, t.transaction_number DESC';
    } else if (sort_party === 'desc') {
      orderBy = 'ORDER BY p.name DESC, t.date DESC, t.transaction_number DESC';
    } else if (sort_type === 'asc') {
      orderBy = 'ORDER BY t.type ASC, t.date DESC, t.transaction_number DESC';
    } else if (sort_type === 'desc') {
      orderBy = 'ORDER BY t.type DESC, t.date DESC, t.transaction_number DESC';
    }

    const rows = await db.queryAll(`
      SELECT
        t.id,
        t.transaction_number,
        t.type,
        t.date,
        t.total,
        t.bill_verified_at,
        t.bill_verify_mode,
        p.name AS party_name,
        (
          SELECT COUNT(*)::int FROM transaction_items ti WHERE ti.transaction_id = t.id
        ) AS item_count,
        (
          SELECT COUNT(*)::int FROM transaction_items ti
          WHERE ti.transaction_id = t.id AND ti.is_verified = TRUE
        ) AS verified_count
      FROM transactions t
      LEFT JOIN parties p ON p.id = t.party_id
      WHERE ${where}
      ${orderBy}
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    res.status(200).json(rows);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
