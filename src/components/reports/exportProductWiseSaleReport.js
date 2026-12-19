const Joi = require('joi');
const XLSX = require('xlsx');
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
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    search: Joi.string().max(200).allow('').default(''),
    category_id: Schema.uuid().optional(),
    metal: Joi.string().max(100).allow('').optional(),
  }),
};

const EXPORT_FILE_NAME = 'product-wise-sale-report.xlsx';

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  const {
    from,
    to,
    search = '',
    category_id,
    metal,
  } = req.customQuery;

  try {
    req.user.permissionCheck(store_id, 'inventory.read');

    const pm = Database.parameter();
    let productWhere = `psd.store_id = ${pm.i(store_id)} AND psd.is_active = true`;
    if (search) productWhere += ` AND p.name ILIKE ${pm.i(`%${search}%`)}`;
    if (category_id) productWhere += ` AND p.category_id = ${pm.i(category_id)}`;
    if (metal) productWhere += ` AND COALESCE(p.meta->>'metal', '') ILIKE ${pm.i(`%${metal}%`)}`;

    const { effectiveFrom, effectiveTo } = resolveReportDateRange(from, to);

    const rows = await db.queryAll(`
      WITH filtered_products AS (
        SELECT
          p.id,
          p.name,
          json_build_object('id', pc.id, 'name', pc.name) as category,
          COALESCE(p.meta->>'metal', '') as metal_category
        FROM products p
        INNER JOIN product_store_details psd ON psd.product_id = p.id
        LEFT JOIN product_categories pc ON pc.id = p.category_id
        WHERE ${productWhere}
      ),
      sales_data AS (
        SELECT
          ti.product_id,
          COALESCE(SUM(ti.total_quantity), 0) as quantity_sold,
          COALESCE(SUM(ti.total), 0) as total_selling_amount,
          COALESCE(SUM(ti.purchase_fifo_rate * ti.total_quantity), 0) as total_purchase_amount
        FROM transaction_items ti
        INNER JOIN transactions t ON t.id = ti.transaction_id
        WHERE
          t.store_id = ${pm.i(store_id)}
          AND t.is_deleted = false
          AND t.type IN ('sale', 'sale_order')
          AND t.date >= ${pm.i(effectiveFrom.toISOString())}
          AND t.date <= ${pm.i(effectiveTo.toISOString())}
        GROUP BY ti.product_id
      )
      SELECT
        fp.id,
        fp.name,
        fp.category,
        fp.metal_category,
        COALESCE(sd.quantity_sold, 0) as quantity_sold,
        ROUND(COALESCE(sd.total_selling_amount, 0)::numeric, 2) as total_selling_amount,
        ROUND(COALESCE(sd.total_purchase_amount, 0)::numeric, 2) as total_purchase_amount,
        ROUND((COALESCE(sd.total_selling_amount, 0) - COALESCE(sd.total_purchase_amount, 0))::numeric, 2) as total_profit,
        CASE
          WHEN COALESCE(sd.total_selling_amount, 0) > 0
            THEN ROUND((((COALESCE(sd.total_selling_amount, 0) - COALESCE(sd.total_purchase_amount, 0)) / COALESCE(sd.total_selling_amount, 0)) * 100)::numeric, 2)
          ELSE 0
        END as gm_percent
      FROM filtered_products fp
      LEFT JOIN sales_data sd ON sd.product_id = fp.id
      ORDER BY total_profit DESC, fp.name ASC
    `, pm.values);

    const exportRows = rows.map((row, index) => ({
      'Sr. No.': index + 1,
      'Product Name': row.name || '-',
      Category: row.category?.name || '-',
      'Metal Category': row.metal_category || '-',
      'Quantity Sold': Number(row.quantity_sold || 0),
      'Total Selling Amount': Number(row.total_selling_amount || 0),
      'Total Purchase Amount': Number(row.total_purchase_amount || 0),
      'Total Profit': Number(row.total_profit || 0),
      'GM (%)': Number(row.gm_percent || 0),
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Product Wise Sales');
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${EXPORT_FILE_NAME}"`);
    res.status(200).send(buffer);
  } catch (error) {
    next(error);
  }
};
