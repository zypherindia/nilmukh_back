const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    year: Joi.number().integer().min(2000).max(2100).default(new Date().getFullYear()),
    search: Joi.string().max(200).allow('').default(''),
    category_id: Schema.uuid().optional(),
    metal: Joi.string().max(100).allow('').optional(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    year = new Date().getFullYear(),
    search = '',
    category_id,
    metal,
    limit = 100,
    offset = 0,
  } = req.customQuery;

  req.user.permissionCheck(store_id, 'inventory.read');

  const db = await Database.getConnection();

  try {
    const pm = Database.parameter();
    let where = `psd.store_id = ${pm.i(store_id)} AND psd.is_active = true`;

    if (category_id) where += ` AND p.category_id = ${pm.i(category_id)}`;
    if (search) where += ` AND p.name ILIKE ${pm.i(`%${search}%`)}`;
    if (metal) where += ` AND COALESCE(p.meta->>'metal', '') ILIKE ${pm.i(`%${metal}%`)}`;

    const yearStart = new Date(Number(year), 0, 1);
    yearStart.setHours(0, 0, 0, 0);
    const yearEnd = new Date(Number(year), 11, 31);
    yearEnd.setHours(23, 59, 59, 999);

    const rows = await db.queryAll(`
      WITH filtered_products AS (
        SELECT
          p.id,
          p.name,
          p.meta,
          json_build_object('id', pc.id, 'name', pc.name) as category,
          json_build_object('id', spc.id, 'name', spc.name) as sub_category
        FROM products p
        INNER JOIN product_store_details psd ON psd.product_id = p.id
        LEFT JOIN product_categories pc ON pc.id = p.category_id
        LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
        WHERE ${where}
      ),
      monthly_sales AS (
        SELECT
          ti.product_id,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 1 THEN ti.total_quantity ELSE 0 END), 0) as jan,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 2 THEN ti.total_quantity ELSE 0 END), 0) as feb,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 3 THEN ti.total_quantity ELSE 0 END), 0) as mar,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 4 THEN ti.total_quantity ELSE 0 END), 0) as apr,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 5 THEN ti.total_quantity ELSE 0 END), 0) as may,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 6 THEN ti.total_quantity ELSE 0 END), 0) as jun,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 7 THEN ti.total_quantity ELSE 0 END), 0) as jul,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 8 THEN ti.total_quantity ELSE 0 END), 0) as aug,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 9 THEN ti.total_quantity ELSE 0 END), 0) as sep,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 10 THEN ti.total_quantity ELSE 0 END), 0) as oct,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 11 THEN ti.total_quantity ELSE 0 END), 0) as nov,
          COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM t.date) = 12 THEN ti.total_quantity ELSE 0 END), 0) as dec
        FROM transaction_items ti
        INNER JOIN transactions t ON t.id = ti.transaction_id
        WHERE
          t.store_id = ${pm.i(store_id)}
          AND t.is_deleted = false
          AND t.type IN ('sale', 'sale_order')
          AND t.date >= ${pm.i(yearStart.toISOString())}
          AND t.date <= ${pm.i(yearEnd.toISOString())}
        GROUP BY ti.product_id
      )
      SELECT
        fp.id,
        fp.name,
        fp.category,
        fp.sub_category,
        COALESCE(fp.meta->>'metal', '') as metal_category,
        COALESCE(ms.jan, 0) as jan,
        COALESCE(ms.feb, 0) as feb,
        COALESCE(ms.mar, 0) as mar,
        COALESCE(ms.apr, 0) as apr,
        COALESCE(ms.may, 0) as may,
        COALESCE(ms.jun, 0) as jun,
        COALESCE(ms.jul, 0) as jul,
        COALESCE(ms.aug, 0) as aug,
        COALESCE(ms.sep, 0) as sep,
        COALESCE(ms.oct, 0) as oct,
        COALESCE(ms.nov, 0) as nov,
        COALESCE(ms.dec, 0) as dec
      FROM filtered_products fp
      LEFT JOIN monthly_sales ms ON ms.product_id = fp.id
      ORDER BY fp.name ASC
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    res.status(200).json(rows);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
