const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { ROOT_CATEGORY_JOINS, PRODUCT_TYPE_SELECT_SQL } = require('@/components/product/category/productCategoryType.helper');

function resolveReportDateRange(from, to) {
  const hasFrom = !!from;
  const hasTo = !!to;

  if (!hasFrom && !hasTo) return { effectiveFrom: null, effectiveTo: null };

  if (hasFrom && hasTo) {
    const fromDate = new Date(from);
    const toDate = new Date(to);
    fromDate.setHours(0, 0, 0, 0);
    toDate.setHours(23, 59, 59, 999);
    return { effectiveFrom: fromDate, effectiveTo: toDate };
  }

  const single = new Date(hasFrom ? from : to);
  const start = new Date(single);
  const end = new Date(single);
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  return { effectiveFrom: start, effectiveTo: end };
}

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    status: Joi.string().valid('all', 'enabled', 'disabled').default('all'),
    search: Joi.string().trim().max(200).allow('', null),
    product_id: Schema.uuid().optional(),
    category_id: Schema.uuid().optional(),
    sub_category_id: Schema.uuid().optional(),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    from,
    to,
    status = 'all',
    search = '',
    product_id,
    category_id,
    sub_category_id,
    offset = 0,
    limit = 80,
  } = req.customQuery;

  req.user.permissionCheck(store_id, 'product.read');

  const db = await Database.getConnection();
  const pm = Database.parameter();

  try {
    const { effectiveFrom, effectiveTo } = resolveReportDateRange(from, to);

    let where = `
      psd.store_id = ${pm.i(store_id)}
      AND psd.is_active = true
      AND p.is_raw_product = false
    `;

    let statusClause = '';
    if (status === 'enabled') statusClause = ' AND psd.show_on_web = true';
    if (status === 'disabled') statusClause = ' AND psd.show_on_web = false';

    if (effectiveFrom) {
      where += ` AND psd.updated_at >= ${pm.i(effectiveFrom)}`;
    }
    if (effectiveTo) {
      where += ` AND psd.updated_at <= ${pm.i(effectiveTo)}`;
    }

    if (search) {
      const term = `%${search}%`;
      where += ` AND (
        p.name ILIKE ${pm.i(term)}
        OR EXISTS (
          SELECT 1 FROM barcodes b
          WHERE b.product_id = p.id AND b.code ILIKE ${pm.i(term)}
        )
      )`;
    }

    if (product_id) {
      where += ` AND p.id = ${pm.i(product_id)}`;
    }

    if (category_id) {
      where += ` AND p.category_id = ${pm.i(category_id)}`;
    }

    if (sub_category_id) {
      where += ` AND p.sub_category_id = ${pm.i(sub_category_id)}`;
    }

    const summaryWhere = where;
    const rowWhere = `${where}${statusClause}`;

    const summary = await db.queryOne(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE psd.show_on_web = true)::int AS enabled,
        COUNT(*) FILTER (WHERE psd.show_on_web = false)::int AS disabled
      FROM product_store_details psd
      INNER JOIN products p ON p.id = psd.product_id
      WHERE ${summaryWhere}
    `, pm.values);

    const rows = await db.queryAll(`
      SELECT
        p.id AS product_id,
        p.name,
        (
          SELECT b.code FROM barcodes b
          WHERE b.product_id = p.id
          ORDER BY b.created_at ASC
          LIMIT 1
        ) AS barcode,
        ${PRODUCT_TYPE_SELECT_SQL},
        json_build_object('id', pc.id, 'name', pc.name) AS category,
        json_build_object('id', spc.id, 'name', spc.name) AS sub_category,
        psd.show_on_web,
        psd.updated_at,
        u.name AS updated_by_name
      FROM product_store_details psd
      INNER JOIN products p ON p.id = psd.product_id
      LEFT JOIN product_categories pc ON p.category_id = pc.id
      LEFT JOIN product_categories spc ON p.sub_category_id = spc.id
      ${ROOT_CATEGORY_JOINS}
      LEFT JOIN users u ON u.id = psd.updated_by
      WHERE ${rowWhere}
      ORDER BY psd.show_on_web DESC, psd.updated_at DESC, p.name ASC
      OFFSET ${pm.i(offset)} LIMIT ${pm.i(limit)}
    `, pm.values);

    res.status(200).json({ summary, rows });
  } finally {
    db.release();
  }
};
