const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { excludeDeletedParty } = require('@/utils/partyActive');
const { IST_TZ, toIstCalendarDate } = require('@/utils/istDateRange');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    type: Joi.string().valid('sale', 'sale_return', 'all').default('all'),
    search: Joi.string().trim().max(200).allow('', null),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    from,
    to,
    type = 'all',
    search = '',
    offset = 0,
    limit = 100,
  } = req.customQuery;

  req.user.permissionCheck(store_id, 'transaction.read');

  const db = await Database.getConnection();
  const pm = Database.parameter();

  try {
    const fromDay = from ? toIstCalendarDate(from) : null;
    const toDay = to ? toIstCalendarDate(to) : null;
    const istDateCol = `(t.date AT TIME ZONE '${IST_TZ}')::date`;

    let where = `
      t.store_id = ${pm.i(store_id)}
      AND t.is_deleted = FALSE
      AND t.type IN ('sale', 'sale_return')
    `;
    where += excludeDeletedParty('t.party_id');

    if (fromDay) where += ` AND ${istDateCol} >= ${pm.i(fromDay)}::date`;
    if (toDay) where += ` AND ${istDateCol} <= ${pm.i(toDay)}::date`;
    if (type !== 'all') where += ` AND t.type = ${pm.i(type)}`;

    if (search) {
      where += ` AND (
        t.transaction_number::text ILIKE ${pm.i(`%${search}%`)}
        OR p.name ILIKE ${pm.i(`%${search}%`)}
      )`;
    }

    const summary = await db.queryOne(`
      WITH bill_lines AS (
        SELECT
          t.id,
          t.type,
          t.sub_total,
          t.discount,
          t.cash_discount,
          SUM(
            CASE WHEN t.type = 'sale'
              THEN COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity
              ELSE -COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity
            END
          ) AS total_purchase_price,
          SUM(
            CASE WHEN t.type = 'sale'
              THEN (
                (ti.rate * ti.total_quantity * (1 - COALESCE(ti.discount, 0) / 100.0))
                - (COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity)
              )
              ELSE -(
                (ti.rate * ti.total_quantity * (1 - COALESCE(ti.discount, 0) / 100.0))
                - (COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity)
              )
            END
          ) AS line_profit
        FROM transactions t
        JOIN transaction_items ti ON ti.transaction_id = t.id
        JOIN products pr ON pr.id = ti.product_id
        LEFT JOIN parties p ON p.id = t.party_id
        LEFT JOIN product_store_details psd
          ON psd.product_id = pr.id AND psd.store_id = t.store_id AND psd.is_active = true
        WHERE ${where}
        GROUP BY t.id, t.type, t.sub_total, t.discount, t.cash_discount
      )
      SELECT
        COUNT(*)::int AS total_bills,
        ROUND(COALESCE(SUM(
          CASE WHEN type = 'sale' THEN sub_total ELSE -sub_total END
        ), 0)::numeric, 2) AS total_sale_amount,
        ROUND(COALESCE(SUM(total_purchase_price), 0)::numeric, 2) AS total_purchase_cost,
        ROUND(COALESCE(SUM(
          line_profit - (cash_discount + (sub_total * discount / 100.0))
        ), 0)::numeric, 2) AS total_profit,
        CASE
          WHEN COALESCE(SUM(total_purchase_price), 0) = 0 THEN NULL
          ELSE ROUND((
            COALESCE(SUM(line_profit - (cash_discount + (sub_total * discount / 100.0))), 0)
            / NULLIF(SUM(total_purchase_price), 0) * 100
          )::numeric, 2)
        END AS profit_percent
      FROM bill_lines
    `, pm.values);

    const rows = await db.queryAll(`
      WITH bill_lines AS (
        SELECT
          t.id,
          t.transaction_number,
          t.date,
          t.type,
          t.sub_total,
          t.discount,
          t.cash_discount,
          t.total,
          p.name AS party_name,
          p.type AS party_type,
          SUM(
            CASE WHEN t.type = 'sale' THEN ti.total_quantity ELSE -ti.total_quantity END
          ) AS total_quantity,
          SUM(
            CASE WHEN t.type = 'sale' THEN ti.box ELSE -ti.box END
          ) AS total_boxes,
          SUM(
            CASE WHEN t.type = 'sale'
              THEN COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity
              ELSE -COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity
            END
          ) AS total_purchase_price,
          SUM(
            CASE WHEN t.type = 'sale'
              THEN (
                (ti.rate * ti.total_quantity * (1 - COALESCE(ti.discount, 0) / 100.0))
                - (COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity)
              )
              ELSE -(
                (ti.rate * ti.total_quantity * (1 - COALESCE(ti.discount, 0) / 100.0))
                - (COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity)
              )
            END
          ) AS line_profit
        FROM transactions t
        JOIN transaction_items ti ON ti.transaction_id = t.id
        JOIN products pr ON pr.id = ti.product_id
        LEFT JOIN parties p ON p.id = t.party_id
        LEFT JOIN product_store_details psd
          ON psd.product_id = pr.id AND psd.store_id = t.store_id AND psd.is_active = true
        WHERE ${where}
        GROUP BY
          t.id, t.transaction_number, t.date, t.type,
          t.sub_total, t.discount, t.cash_discount, t.total,
          p.name, p.type
      )
      SELECT
        id,
        transaction_number,
        date,
        type,
        party_name,
        party_type,
        total_quantity,
        total_boxes,
        ROUND(total_purchase_price::numeric, 2) AS total_purchase_price,
        ROUND(
          (CASE WHEN type = 'sale' THEN sub_total ELSE -sub_total END)::numeric,
          2
        ) AS total_sale_price,
        ROUND((cash_discount + (sub_total * discount / 100.0))::numeric, 2) AS bill_discount,
        ROUND((line_profit - (cash_discount + (sub_total * discount / 100.0)))::numeric, 2) AS profit,
        CASE
          WHEN total_purchase_price = 0 THEN NULL
          ELSE ROUND((
            (line_profit - (cash_discount + (sub_total * discount / 100.0)))
            / NULLIF(total_purchase_price, 0) * 100
          )::numeric, 2)
        END AS profit_percent,
        total
      FROM bill_lines
      ORDER BY date DESC, transaction_number DESC
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    res.status(200).json({
      summary: {
        total_bills: Number(summary?.total_bills) || 0,
        total_sale_amount: Number(summary?.total_sale_amount) || 0,
        total_purchase_cost: Number(summary?.total_purchase_cost) || 0,
        total_profit: Number(summary?.total_profit) || 0,
        profit_percent: summary?.profit_percent != null ? Number(summary.profit_percent) : null,
      },
      rows,
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
