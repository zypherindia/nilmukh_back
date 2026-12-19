const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

// List Supplier Bills

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
    type: Joi.string().valid('purchase', 'purchase_return').optional(),
    serial_number: Joi.number().integer().min(1).optional(),
    search: Joi.string().max(200).allow('').default(''),
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    status: Joi.string().valid('pending', 'approved', 'rejected').optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const {
    store_id,
    offset = 0,
    limit = 30,
    type,
    serial_number,
    search = '',
    from,
    to,
    status,
  } = req.customQuery || req.query || {};

  const pm = Database.parameter();
  

  let where = ` st.store_id = ${pm.i(store_id)} `;
  if (type) where += ` AND st.type = ${pm.i(type)} `;
  if (status) where += ` AND st.status = ${pm.i(status)} `;
  if (serial_number) where += ` AND st.serial_number = ${pm.i(serial_number)} `;
  if (search) {
    const searchText = `%${search}%`;
    where += ` AND (
      st.serial_number::text ILIKE ${pm.i(searchText)}
      OR COALESCE(st.remark, '') ILIKE ${pm.i(searchText)}
      OR COALESCE(p.name, '') ILIKE ${pm.i(searchText)}
    ) `;
  }
  if (from) where += ` AND st.date >= ${pm.i(from.toISOString())} `;
  if (to) {
    const endOfDay = new Date(to);
    endOfDay.setHours(23, 59, 59, 999);
    where += ` AND st.date <= ${pm.i(endOfDay.toISOString())} `;
  }

  const bills = await db.queryAll(`
    SELECT
      st.*,
      COUNT(*) OVER()::int AS pagination_total_count,
      COALESCE(SUM(sti.quantity), 0)::numeric AS quantity,
      COALESCE(COUNT(sti.product_id), 0)::int AS total_products,
      json_build_object(
        'id', p.id,
        'name', p.name,
        'phone_number', p.phone_number
      ) AS party
    FROM supplier_transactions st
    LEFT JOIN supplier_transaction_items sti ON sti.transaction_id = st.id
    LEFT JOIN parties p ON p.id = st.party_id
    WHERE ${where}
    GROUP BY st.id, p.id, p.name, p.phone_number
    ORDER BY st.created_at DESC
    LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
  `, pm.values);

  return res.status(200).json(bills);
};
