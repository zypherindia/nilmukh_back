const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { excludeDeletedParty } = require('@/utils/partyActive');

// list inventory transactions

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    product_id: Schema.uuid().required(),
    _type: Joi.string().valid('manual', 'transaction').optional(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
    type: Joi.string().valid('in', 'out').optional(),
    category: Joi.string().valid('manual', 'sale', 'purchase', 'purchase_return', 'sale_return', 'stock_send', 'stock_receive', 'conversion').optional(),
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    sort_closing_stock: Joi.string().valid('asc', 'desc').optional(),
    sort_party_name: Joi.string().valid('asc', 'desc').optional(),
  }),
};

/** Bill edit can reset t.date; closing stock must follow original bill order (created_at). */
const STOCK_WINDOW_ORDER = 'sort_at ASC, line_serial ASC, row_id ASC';

exports.controller = async (req, res, next) => {
  const { store_id, product_id } = req.query;
  const { limit, offset, type, from, to, _type, category, sort_closing_stock, sort_party_name } = req.customQuery;

  req.user.permissionCheck(store_id, 'inventory.transaction.read');
  const db = await Database.getConnection();

  try {
    const pm = Database.parameter();
    pm.i(store_id);
    pm.i(product_id);

    let whereClause = 'TRUE';
    if (_type) whereClause += ` AND twcs._type = ${pm.i(_type)}`;
    if (type) whereClause += ` AND twcs.type = ${pm.i(type)}`;
    if (category) whereClause += ` AND twcs.category = ${pm.i(category)}`;
    if (from) whereClause += ` AND twcs.date >= ${pm.i(from.toISOString())}`;
    if (to) whereClause += ` AND twcs.date <= ${pm.i(to.toISOString())}`;

    let orderClause = `twcs.sort_at DESC, twcs.line_serial DESC, twcs.row_id DESC`;
    if (sort_closing_stock === 'desc') {
      orderClause = `twcs.closing_stock_boxes DESC NULLS LAST, twcs.sort_at DESC, twcs.row_id DESC`;
    } else if (sort_closing_stock === 'asc') {
      orderClause = `twcs.closing_stock_boxes ASC NULLS LAST, twcs.sort_at DESC, twcs.row_id DESC`;
    }
    if (sort_party_name === 'asc') {
      orderClause = `twcs.party_name ASC NULLS LAST, twcs.sort_at DESC, twcs.row_id DESC`;
    } else if (sort_party_name === 'desc') {
      orderClause = `twcs.party_name DESC NULLS LAST, twcs.sort_at DESC, twcs.row_id DESC`;
    }

    const inventoryTransactions = await db.queryAll(`
      WITH
        direct_inventory_transactions AS (
          SELECT
            id,
            'manual' as _type,
            type,
            'manual' as category,
            quantity,
            qty_per_box,
            boxes,
            NULL::numeric as purchase_fifo_rate,
            NULL::numeric as discount,
            NULL::text as party_name,
            NULL::numeric as bill_rate,
            NULL::numeric as currency_rate,
            created_at as date,
            created_by,
            remark as description,
            store_id,
            product_id,
            created_at as sort_at,
            0::int as line_serial,
            id as row_id
          FROM inventory_transactions
          WHERE store_id = $1 AND product_id = $2
        ),
        transaction_inventory_transactions AS (
          SELECT
            t.id,
            'transaction' as _type,
            CASE
              WHEN t.type = 'sale' OR t.type = 'purchase_return' OR t.type = 'stock_send' THEN 'out'
              WHEN t.type = 'purchase' OR t.type = 'sale_return' OR t.type = 'stock_receive' THEN 'in'
            END as type,
            t.type as category,
            ti.total_quantity as quantity,
            ti.box_quantity::int as qty_per_box,
            ti.box::int as boxes,
            ti.purchase_fifo_rate,
            ti.discount,
            p.name as party_name,
            ti.rate as bill_rate,
            COALESCE(t.currency_rate, 1) as currency_rate,
            t.date,
            t.created_by,
            t.remark as description,
            t.store_id,
            ti.product_id,
            t.created_at as sort_at,
            COALESCE(ti.line_serial, 0) as line_serial,
            ti.id as row_id
          FROM transactions t
          JOIN transaction_items ti ON ti.transaction_id = t.id
          LEFT JOIN parties p ON p.id = t.party_id
          WHERE t.store_id = $1 AND ti.product_id = $2 AND t.is_deleted = FALSE
            AND t.type IN ('sale', 'purchase_return', 'stock_send', 'purchase', 'sale_return', 'stock_receive')
            ${excludeDeletedParty('t.party_id')}
        ),
        product_create_conversions AS (
          SELECT
            pc.id as id,
            'product_conversion' as _type,
            'in' as type,
            'conversion' as category,
            pc.quantity,
            NULL::int as qty_per_box,
            NULL::int as boxes,
            NULL::numeric as purchase_fifo_rate,
            NULL::numeric as discount,
            NULL::text as party_name,
            NULL::numeric as bill_rate,
            NULL::numeric as currency_rate,
            pc.created_at as date,
            pc.created_by,
            pc.remark as description,
            pc.store_id,
            pc.product_id,
            pc.created_at as sort_at,
            0::int as line_serial,
            pc.id as row_id
          FROM product_conversions pc
          WHERE pc.store_id = $1 AND pc.product_id = $2
        ),
        product_delete_conversions AS (
          SELECT
            pc.id,
            'product_conversion' as _type,
            'out' as type,
            'conversion' as category,
            (pci.quantity * pc.quantity) as quantity,
            NULL::int as qty_per_box,
            NULL::int as boxes,
            NULL::numeric as purchase_fifo_rate,
            NULL::numeric as discount,
            NULL::text as party_name,
            NULL::numeric as bill_rate,
            NULL::numeric as currency_rate,
            pc.created_at as date,
            pc.created_by,
            pc.remark as description,
            pc.store_id,
            pci.product_id,
            pc.created_at as sort_at,
            0::int as line_serial,
            pci.product_id as row_id
          FROM product_conversion_items pci
          LEFT JOIN product_conversions pc ON pc.id = pci.product_conversion_id
          WHERE pc.store_id = $1 AND pci.product_id = $2
        ),
        combined_transactions AS (
          SELECT * FROM direct_inventory_transactions
          UNION ALL
          SELECT * FROM transaction_inventory_transactions
          UNION ALL
          SELECT * FROM product_create_conversions
          UNION ALL
          SELECT * FROM product_delete_conversions
        ),
        transactions_with_stock AS (
          SELECT
            *,
            CASE
              WHEN type = 'in' THEN COALESCE(NULLIF(boxes, 0), 0)
              WHEN type = 'out' THEN -COALESCE(NULLIF(boxes, 0), 0)
            END as stock_boxes_change,
            CASE
              WHEN type = 'in' THEN
                COALESCE(
                  NULLIF(quantity, 0),
                  COALESCE(NULLIF(boxes, 0), 0) * COALESCE(NULLIF(qty_per_box, 0), 1),
                  0
                )
              WHEN type = 'out' THEN
                -COALESCE(
                  NULLIF(quantity, 0),
                  COALESCE(NULLIF(boxes, 0), 0) * COALESCE(NULLIF(qty_per_box, 0), 1),
                  0
                )
            END as stock_qty_change
          FROM combined_transactions
        ),
        transactions_with_closing_stock AS (
          SELECT
            *,
            SUM(stock_boxes_change) OVER (
              ORDER BY ${STOCK_WINDOW_ORDER}
            ) as closing_stock_boxes,
            SUM(stock_qty_change) OVER (
              ORDER BY ${STOCK_WINDOW_ORDER}
            ) as closing_stock
          FROM transactions_with_stock
        )
      SELECT
        twcs.*,

        CASE WHEN twcs.created_by IS NULL THEN NULL ELSE
          json_build_object(
            'id', u.id,
            'name', u.name,
            'phone_number', u.phone_number
          )
        END as created_by

      FROM transactions_with_closing_stock twcs
      LEFT JOIN users u ON twcs.created_by = u.id
      WHERE ${whereClause}
      ORDER BY ${orderClause}
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    if (inventoryTransactions.length > 0) req.user.permissionCheck(inventoryTransactions[0].store_id, 'inventory.read');

    res.status(200).json(inventoryTransactions);

  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
