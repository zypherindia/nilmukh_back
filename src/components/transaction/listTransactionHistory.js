const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

// List Transaction History
exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
  }),
};

/**
 *
 * @param {AppRequest} req
 */
exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const { offset = 0, limit = 30 } = req.customQuery;

  const db = await Database.getConnection();
  const pm = Database.parameter();

  try {
    const transaction = await db.queryOne(
      'SELECT id, store_id FROM transactions WHERE id = $1',
      [transaction_id],
    );
    if (!transaction) throw new ServerError('NOT_FOUND', 'Transaction not found');

    req.user.permissionCheck(transaction.store_id, 'transaction.read');

    const histories = await db.queryAll(`
      SELECT
        th.id,
        th.bill_id,
        th.old_data,
        th.new_data,
        th.created_at,
        COUNT(*) OVER() as pagination_total_count,
        CASE WHEN th.created_by IS NULL THEN NULL ELSE
          json_build_object(
            'id', u.id,
            'name', u.name,
            'phone_number', u.phone_number
          )
        END as created_by
      FROM transaction_history th
      LEFT JOIN users u ON u.id = th.created_by
      WHERE th.bill_id = ${pm.i(transaction_id)}
      ORDER BY th.created_at DESC
      OFFSET ${pm.i(offset)}
      LIMIT ${pm.i(limit)}
    `, pm.values);

    const parseMaybeJson = (value) => {
      if (typeof value !== 'string') return value;
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    };

    const productIds = new Set();
    histories.forEach((history) => {
      const oldData = parseMaybeJson(history.old_data) || {};
      const newData = parseMaybeJson(history.new_data) || {};
      const oldItems = Array.isArray(oldData.items) ? oldData.items : [];
      const newItems = Array.isArray(newData.items) ? newData.items : [];

      [...oldItems, ...newItems].forEach((item) => {
        const id = item?.product_id;
        if (id) productIds.add(id);
      });
    });

    let productNameMap = new Map();
    if (productIds.size > 0) {
      const productRows = await db.queryAll(
        'SELECT id, name FROM products WHERE id = ANY($1::uuid[])',
        [[...productIds]],
      );
      productNameMap = new Map(productRows.map((product) => [String(product.id), product.name]));
    }

    const historiesWithNames = histories.map((history) => {
      const oldData = parseMaybeJson(history.old_data) || {};
      const newData = parseMaybeJson(history.new_data) || {};

      const addNames = (items) => {
        const safeItems = Array.isArray(items) ? items : [];
        return safeItems.map((item) => {
          const productName = productNameMap.get(String(item?.product_id)) || null;
          return {
            ...item,
            product_name: productName,
          };
        });
      };

      return {
        ...history,
        old_data: {
          ...oldData,
          items: addNames(oldData.items),
        },
        new_data: {
          ...newData,
          items: addNames(newData.items),
        },
      };
    });

    res.send(historiesWithNames);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
