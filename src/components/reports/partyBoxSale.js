const Joi = require("joi");
const Database = require("@/service/database");
const Schema = require("@/config/validationSchema");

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
    party_id: Schema.uuid().required(),
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    min_boxes: Joi.number().integer().min(1).default(1),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const { party_id, from, to, min_boxes } = req.customQuery;

  req.user.permissionCheck(store_id, "inventory.read");

  const db = await Database.getConnection();

  try {
    const pm = Database.parameter();
    pm.i(store_id);
    pm.i(party_id);

    const { effectiveFrom, effectiveTo } = resolveReportDateRange(from, to);
    pm.i(effectiveFrom.toISOString());
    pm.i(effectiveTo.toISOString());

    const rows = await db.queryAll(
      `
        WITH filtered_products AS (
          SELECT
            p.id,
            p.name AS product_name,
            pc.name AS category_name
          FROM products p
          INNER JOIN product_store_details psd ON psd.product_id = p.id
          LEFT JOIN product_categories pc ON pc.id = p.category_id
          WHERE psd.store_id = $1 AND psd.is_active = true
        ),
        sales_data AS (
          SELECT
            ti.product_id,
            COALESCE(SUM(ti.box), 0)::int AS total_boxes_sold,
            COALESCE(SUM(ti.total_quantity), 0)::int AS total_quantity_sold,
            COALESCE(SUM(ti.total), 0) AS total_selling_amount,
            COALESCE(SUM(ti.purchase_fifo_rate * ti.total_quantity), 0) AS total_purchase_amount
          FROM transaction_items ti
          INNER JOIN transactions t ON t.id = ti.transaction_id
          WHERE t.store_id = $1
            AND t.party_id = $2
            AND t.is_deleted = false
            AND t.type IN ('sale', 'sale_order')
            AND t.date >= $3
            AND t.date <= $4
          GROUP BY ti.product_id
          HAVING COALESCE(SUM(ti.box), 0) >= ${pm.i(min_boxes)}
        )
        SELECT
          fp.id AS product_id,
          fp.product_name,
          fp.category_name,
          sd.total_boxes_sold,
          sd.total_quantity_sold,
          ROUND(sd.total_selling_amount::numeric, 2) AS total_selling_amount,
          ROUND(sd.total_purchase_amount::numeric, 2) AS total_purchase_amount,
          ROUND((sd.total_selling_amount - sd.total_purchase_amount)::numeric, 2) AS total_profit,
          CASE
            WHEN sd.total_selling_amount > 0
              THEN ROUND((((sd.total_selling_amount - sd.total_purchase_amount) / sd.total_selling_amount) * 100)::numeric, 2)
            ELSE 0
          END AS gm_percent
        FROM sales_data sd
        INNER JOIN filtered_products fp ON fp.id = sd.product_id
        ORDER BY sd.total_boxes_sold DESC, total_profit DESC;
      `,
      pm.values
    );

    res.status(200).json(rows);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
