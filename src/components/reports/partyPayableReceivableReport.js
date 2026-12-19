const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { checkPartyAnyRead } = require('@/utils/partyPermission');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    search: Joi.string().max(200).allow('').default(''),
    type: Joi.string().valid('customer', 'supplier', 'store', 'all').default('all'),
    balance_filter: Joi.string().valid('all', 'receivable', 'payable', 'any').default('any'),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const { search, type, balance_filter } = req.customQuery;

  const db = await Database.getConnection();

  try {
    checkPartyAnyRead(req, store_id);

    const pm = Database.parameter();
    let whereClause = `WHERE p.store_id = ${pm.i(store_id)}`;
    if (type && type !== 'all') {
      whereClause += ` AND p.type = ${pm.i(type)}`;
    }
    if (search) {
      const term = `%${search}%`;
      whereClause += `
        AND (
          p.name ILIKE ${pm.i(term)} OR
          COALESCE(p.phone_number, '') ILIKE ${pm.i(term)} OR
          COALESCE(p.code, '') ILIKE ${pm.i(term)}
        )
      `;
    }

    let balanceWhere = '';
    if (balance_filter === 'receivable') {
      balanceWhere = 'WHERE receivable > 0';
    } else if (balance_filter === 'payable') {
      balanceWhere = 'WHERE payable > 0';
    } else if (balance_filter === 'any') {
      balanceWhere = 'WHERE receivable > 0 OR payable > 0';
    }

    const rows = await db.queryAll(
      `
        SELECT *
        FROM (
          SELECT
            p.id,
            p.name,
            p.phone_number,
            p.code,
            p.type,
            COALESCE(p.balance, 0)::numeric AS balance,
            CASE WHEN COALESCE(p.balance, 0) < 0 THEN ABS(COALESCE(p.balance, 0)) ELSE 0 END AS receivable,
            CASE WHEN COALESCE(p.balance, 0) > 0 THEN COALESCE(p.balance, 0) ELSE 0 END AS payable
          FROM parties p
          ${whereClause}
        ) party_balances
        ${balanceWhere}
        ORDER BY receivable DESC, payable DESC, name ASC
      `,
      pm.values
    );

    const summary = rows.reduce(
      (acc, row) => {
        acc.total_receivable += Number(row.receivable) || 0;
        acc.total_payable += Number(row.payable) || 0;
        return acc;
      },
      { total_receivable: 0, total_payable: 0, party_count: rows.length }
    );

    res.status(200).json({ rows, summary });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
