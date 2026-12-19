const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');

const BILL_SORT = {
  transaction_number: 'transaction_number',
  date: 'date',
  type: 'type',
  total_quantity: 'total_quantity',
  total_purchase_price: 'total_purchase_price',
  total_sale_price: 'total_sale_price',
  bill_discount: 'bill_discount',
  profit: 'profit',
};

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    category_id: Schema.uuid().optional(),
    sub_category_id: Schema.uuid().optional(),
    sort_by: Joi.string()
      .valid(...Object.keys(BILL_SORT))
      .default('date'),
    sort_order: Joi.string().valid('asc', 'desc').default('desc'),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const { from, to, category_id, sub_category_id, sort_by, sort_order } = req.customQuery;

  const db = await Database.getConnection();

  try {
    const party = await db.queryOne(
      'SELECT store_id, type FROM parties WHERE id = $1',
      [party_id],
    );
    if (!party) throw new ServerError('NOT_FOUND', 'Party not found');

    checkParty(req, party.store_id, party.type, 'analytics');

    const isStoreParty = party.type === 'store';
    // Store party: stock_send = sale (outbound). stock_receive = purchase — excluded from profit.
    const outboundType = isStoreParty ? 'stock_send' : 'sale';
    const txnTypes = isStoreParty
      ? "('stock_send')"
      : "('sale', 'sale_return')";

    const pm = Database.parameter();
    pm.i(party_id);

    let whereClause = `
      WHERE t.party_id = $1
        AND t.type IN ${txnTypes}
        AND t.is_deleted = FALSE
    `;

    if (from) whereClause += ` AND t.date >= ${pm.i(from.toISOString())}`;
    if (to) whereClause += ` AND t.date <= ${pm.i(to.toISOString())}`;
    if (category_id) whereClause += ` AND p.category_id = ${pm.i(category_id)}`;
    if (sub_category_id) whereClause += ` AND p.sub_category_id = ${pm.i(sub_category_id)}`;

    const sortCol = BILL_SORT[sort_by] || BILL_SORT.date;
    const sortDir = sort_order === 'asc' ? 'ASC' : 'DESC';

    const bills = await db.queryAll(
      `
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
            MAX(st.serial_number) AS stock_transfer_number,
            SUM(
              CASE WHEN t.type = '${outboundType}' THEN ti.total_quantity ELSE -ti.total_quantity END
            ) AS total_quantity,
            SUM(
              CASE WHEN t.type = '${outboundType}'
                THEN ti.box
                ELSE -ti.box
              END
            ) AS total_boxes,
            SUM(
              CASE WHEN t.type = '${outboundType}'
                THEN COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity
                ELSE -COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity
              END
            ) AS total_purchase_price,
            SUM(
              CASE WHEN t.type = '${outboundType}'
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
          JOIN products p ON p.id = ti.product_id
          LEFT JOIN stock_transfers st ON st.id = t.stock_transfer_id
          LEFT JOIN product_store_details psd
            ON psd.product_id = p.id AND psd.store_id = t.store_id AND psd.is_active = true
          ${whereClause}
          GROUP BY
            t.id, t.transaction_number, t.date, t.type,
            t.sub_total, t.discount, t.cash_discount, t.total
        )
        SELECT
          id AS transaction_id,
          transaction_number,
          stock_transfer_number,
          date,
          type,
          total_quantity,
          total_boxes,
          ROUND(total_purchase_price::numeric, 2) AS total_purchase_price,
          ROUND(
            (CASE WHEN type = '${outboundType}' THEN sub_total ELSE -sub_total END)::numeric,
            2
          ) AS total_sale_price,
          ROUND((cash_discount + (sub_total * discount / 100.0))::numeric, 2) AS bill_discount,
          ROUND((line_profit - (cash_discount + (sub_total * discount / 100.0)))::numeric, 2) AS profit,
          total
        FROM bill_lines
        ORDER BY ${sortCol} ${sortDir}, date DESC
      `,
      pm.values,
    );

    res.status(200).json(bills);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
