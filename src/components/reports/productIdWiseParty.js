const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

function resolveReportDateRange(from, to) {
  const hasFrom = !!from;
  const hasTo = !!to;

  if (!hasFrom && !hasTo) {
    const defaultTo = new Date();
    defaultTo.setHours(23, 59, 59, 999);
    const defaultFrom = new Date(defaultTo);
    defaultFrom.setDate(defaultFrom.getDate() - 29);
    defaultFrom.setHours(0, 0, 0, 0);
    return { effectiveFrom: defaultFrom, effectiveTo: defaultTo };
  }

  if (hasFrom && hasTo) {
    const fromDate = new Date(from);
    const toDate = new Date(to);
    fromDate.setHours(0, 0, 0, 0);
    toDate.setHours(23, 59, 59, 999);
    return { effectiveFrom: fromDate, effectiveTo: toDate };
  }

  if (hasFrom) {
    const sameDayStart = new Date(from);
    const sameDayEnd = new Date(from);
    sameDayStart.setHours(0, 0, 0, 0);
    sameDayEnd.setHours(23, 59, 59, 999);
    return { effectiveFrom: sameDayStart, effectiveTo: sameDayEnd };
  }

  const sameDayStart = new Date(to);
  const sameDayEnd = new Date(to);
  sameDayStart.setHours(0, 0, 0, 0);
  sameDayEnd.setHours(23, 59, 59, 999);
  return { effectiveFrom: sameDayStart, effectiveTo: sameDayEnd };
}

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    product_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id, product_id } = req.params;
  const { from, to, limit = 100, offset = 0 } = req.customQuery;

  req.user.permissionCheck(store_id, 'inventory.read');

  const db = await Database.getConnection();

  try {
    const pm = Database.parameter();
    let where = `
      t.store_id = ${pm.i(store_id)}
      AND t.is_deleted = false
      AND t.type IN ('sale', 'sale_order')
      AND ti.product_id = ${pm.i(product_id)}
    `;

    const { effectiveFrom, effectiveTo } = resolveReportDateRange(from, to);
    where += ` AND t.date >= ${pm.i(effectiveFrom.toISOString())}`;
    where += ` AND t.date <= ${pm.i(effectiveTo.toISOString())}`;

    const partyRows = await db.queryAll(`
      SELECT
        p.id,
        p.name,
        p.phone_number,
        COUNT(DISTINCT t.id)::integer as total_sale_transactions,
        COALESCE(SUM(ti.total_quantity), 0) as total_quantity,
        COALESCE(SUM(ti.total), 0) as total_amount
      FROM transaction_items ti
      INNER JOIN transactions t ON t.id = ti.transaction_id
      INNER JOIN parties p ON p.id = t.party_id
      WHERE ${where}
      GROUP BY p.id, p.name, p.phone_number
      ORDER BY total_quantity DESC, p.name ASC
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    res.status(200).json(partyRows);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
