const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    purchase_request_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
  }),
};

exports.controller = async (req, res, next) => {
  const { purchase_request_id } = req.params;
  const { offset = 0, limit = 30 } = req.customQuery;

  const db = await Database.getConnection();
  const pm = Database.parameter();

  try {
    const bill = await db.queryOne(
      'SELECT id, store_id FROM supplier_transactions WHERE id = $1',
      [purchase_request_id],
    );
    if (!bill) throw new ServerError('NOT_FOUND', 'Purchase request not found');

    req.user.permissionCheck(bill.store_id, 'transaction.read');

    const histories = await db.queryAll(`
      SELECT
        sth.id,
        sth.supplier_transaction_id,
        sth.old_data,
        sth.new_data,
        sth.created_at,
        COUNT(*) OVER() as pagination_total_count,
        CASE WHEN sth.created_by IS NULL THEN NULL ELSE
          json_build_object(
            'id', u.id,
            'name', u.name,
            'phone_number', u.phone_number
          )
        END as created_by
      FROM supplier_transaction_history sth
      LEFT JOIN users u ON u.id = sth.created_by
      WHERE sth.supplier_transaction_id = ${pm.i(purchase_request_id)}
      ORDER BY sth.created_at DESC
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
        const id = item?.product_id || item?.id;
        if (id) productIds.add(id);
      });
    });

    let productNameMap = new Map();
    if (productIds.size > 0) {
      const productRows = await db.queryAll(
        'SELECT id, name FROM products WHERE id = ANY($1::uuid[])',
        [[...productIds]],
      );
      productNameMap = new Map(productRows.map((p) => [String(p.id), p.name]));
    }

    const historiesWithNames = histories.map((history) => {
      const oldData = parseMaybeJson(history.old_data) || {};
      const newData = parseMaybeJson(history.new_data) || {};

      const addNames = (list) => {
        const safeItems = Array.isArray(list) ? list : [];
        return safeItems.map((item) => ({
          ...item,
          product_name: productNameMap.get(String(item?.product_id || item?.id)) || null,
        }));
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
