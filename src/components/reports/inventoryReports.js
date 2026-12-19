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
  }),
  query: Joi.object({
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    search: Joi.string().max(200).allow('').default(''),
    category_id: Schema.uuid().optional(),
    sub_category_id: Schema.uuid().optional(),
    metal: Joi.string().max(100).allow('').optional(),
    party_id: Schema.uuid().optional(),
    sort_orders: Joi.array().items(Joi.object({
      field: Joi.string().valid('name', 'total_out', 'avg_out_per_day', 'remaining_stock', 'days_left').required(),
      order: Joi.string().valid('asc', 'desc').required(),
    })).unique((a, b) => a.field === b.field).default([{ field: 'name', order: 'asc' }]),
  }),
};

exports.partyWiseValidationSchema = {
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
  const { store_id } = req.params;
  const {
    offset = 0,
    limit = 30,
    from,
    to,
    search = '',
    category_id,
    sub_category_id,
    metal,
    party_id,
    sort_orders,
  } = req.customQuery;

  req.user.permissionCheck(store_id, 'inventory.read');

  const db = await Database.getConnection();

  try {
    const pm = Database.parameter();
    let where = `psd.store_id = ${pm.i(store_id)} AND psd.is_active = true`;
    let txWhere = `t.store_id = ${pm.i(store_id)} AND t.is_deleted = false AND t.type IN ('sale', 'sale_order')`;
    let orderBy = 'fp.name ASC';

    if (category_id) where += ` AND p.category_id = ${pm.i(category_id)}`;
    if (sub_category_id) where += ` AND p.sub_category_id = ${pm.i(sub_category_id)}`;
    if (search) where += ` AND p.name ILIKE ${pm.i(`%${search}%`)}`;
    if (metal) where += ` AND COALESCE(p.meta->>'metal', '') ILIKE ${pm.i(`%${metal}%`)}`;

    if (party_id) txWhere += ` AND t.party_id = ${pm.i(party_id)}`;

    if (sort_orders && sort_orders.length > 0) {
      orderBy = sort_orders.map((sortOrder) => {
        if (sortOrder.field === 'name') return `name ${sortOrder.order}`;
        if (sortOrder.field === 'total_out') return `total_out ${sortOrder.order}`;
        if (sortOrder.field === 'avg_out_per_day') return `avg_out_per_day ${sortOrder.order}`;
        if (sortOrder.field === 'remaining_stock') return `remaining_stock ${sortOrder.order}`;
        if (sortOrder.field === 'days_left') return `days_left ${sortOrder.order} NULLS LAST`;
        return null;
      }).filter(Boolean).join(', ');
    }

    const { effectiveFrom, effectiveTo } = resolveReportDateRange(from, to);
    txWhere += ` AND t.date >= ${pm.i(effectiveFrom.toISOString())}`;
    txWhere += ` AND t.date <= ${pm.i(effectiveTo.toISOString())}`;

    const millisecondsPerDay = 24 * 60 * 60 * 1000;
    const dateDiffInDays = Math.floor((effectiveTo - effectiveFrom) / millisecondsPerDay) + 1;
    const daysCount = Math.max(dateDiffInDays, 1);
    const safeDaysCount = Number.isFinite(daysCount) ? daysCount : 1;

    const reports = await db.queryAll(`
      WITH filtered_products AS (
        SELECT
          p.id,
          p.name,
          p.meta,
          COALESCE(i.stock, 0) as remaining_stock,
          json_build_object('id', pc.id, 'name', pc.name) as category,
          json_build_object('id', spc.id, 'name', spc.name) as sub_category
        FROM products p
        INNER JOIN product_store_details psd ON psd.product_id = p.id
        LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = ${pm.i(store_id)}
        LEFT JOIN product_categories pc ON pc.id = p.category_id
        LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
        WHERE ${where}
      ),
      sales AS (
        SELECT
          ti.product_id,
          COALESCE(SUM(ti.total_quantity), 0) as total_out
        FROM transaction_items ti
        INNER JOIN transactions t ON t.id = ti.transaction_id
        WHERE ${txWhere}
        GROUP BY ti.product_id
      ),
      party_sales AS (
        SELECT
          ti.product_id,
          t.party_id,
          COALESCE(SUM(ti.total_quantity), 0) as party_total_out
        FROM transaction_items ti
        INNER JOIN transactions t ON t.id = ti.transaction_id
        WHERE ${txWhere}
        GROUP BY ti.product_id, t.party_id
      ),
      ranked_party AS (
        SELECT
          ps.product_id,
          ps.party_id,
          ps.party_total_out,
          ROW_NUMBER() OVER (PARTITION BY ps.product_id ORDER BY ps.party_total_out DESC, ps.party_id) as row_num
        FROM party_sales ps
      ),
      party_counts AS (
        SELECT
          ps.product_id,
          COUNT(DISTINCT ps.party_id)::integer as party_count
        FROM party_sales ps
        GROUP BY ps.product_id
      )
      SELECT
        fp.id,
        fp.name,
        fp.meta,
        fp.category,
        fp.sub_category,
        COALESCE(s.total_out, 0) as total_out,
        ROUND(CASE WHEN ${safeDaysCount}::numeric > 0 THEN (COALESCE(s.total_out, 0) / ${safeDaysCount}::numeric) ELSE 0 END::numeric, 2) as avg_out_per_day,
        COALESCE(fp.remaining_stock, 0) as remaining_stock,
        CASE
          WHEN ${safeDaysCount}::numeric > 0 AND COALESCE(s.total_out, 0) > 0
            THEN ROUND((COALESCE(fp.remaining_stock, 0) / (COALESCE(s.total_out, 0) / ${safeDaysCount}::numeric))::numeric, 2)
          ELSE NULL
        END as days_left,
        COALESCE(pct.party_count, 0) as party_count,
        CASE
          WHEN rp.party_id IS NULL THEN NULL
          ELSE json_build_object(
            'id', pr.id,
            'name', pr.name,
            'phone_number', pr.phone_number
          )
        END as party
      FROM filtered_products fp
      LEFT JOIN sales s ON s.product_id = fp.id
      LEFT JOIN ranked_party rp ON rp.product_id = fp.id AND rp.row_num = 1
      LEFT JOIN party_counts pct ON pct.product_id = fp.id
      LEFT JOIN parties pr ON pr.id = rp.party_id
      ORDER BY ${orderBy}
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    res.status(200).json(reports);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};

exports.partyWiseController = async (req, res, next) => {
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
