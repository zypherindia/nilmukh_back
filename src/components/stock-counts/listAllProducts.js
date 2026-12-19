const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { linePnL } = require('@/components/stock-counts/stockCountPnL.service');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    stock_count_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
    category_id: Schema.uuid().optional(),
    variant: Joi.string().allow('').optional(),
    is_raw_product: Joi.boolean().optional(),
    is_difference: Joi.boolean().optional(),
    search: Joi.string().trim().max(255).optional()
      .allow(''),
    sort_expected_boxes: Joi.string().valid('asc', 'desc').optional(),
    sort_expected_quantity: Joi.string().valid('asc', 'desc').optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, stock_count_id } = req.params;

  const session = await db.queryOne(
    'SELECT id, is_completed, completed_at, profit_loss_total, date FROM stock_counts WHERE id = $1 AND store_id = $2',
    [stock_count_id, store_id],
  );
  if (!session) throw new ServerError('NOT_FOUND', 'Stock count session not found');

  const {
    category_id,
    variant,
    search,
    offset,
    limit,
    is_raw_product,
    is_difference,
    sort_expected_boxes,
    sort_expected_quantity,
  } = req.customQuery;

  const pmProducts = Database.parameter();
  const whereStockCountProducts = `sci.stock_count_id = ${pmProducts.i(stock_count_id)}`;
  let filtersProducts = '';
  if (category_id) filtersProducts += ` AND p.category_id = ${pmProducts.i(category_id)}`;
  if (variant) filtersProducts += ` AND COALESCE(p.variant, p.meta->>'variant') = ${pmProducts.i(variant)}`;
  if (search) {
    const searchParam = pmProducts.i(search);
    filtersProducts += ` AND (
      p.name ILIKE '%' || ${searchParam} || '%'
      OR COALESCE(p.model, '') ILIKE '%' || ${searchParam} || '%'
      OR COALESCE(p.meta->>'supplier_code', '') ILIKE '%' || ${searchParam} || '%'
    )`;
  }
  if (is_raw_product !== undefined) {
    filtersProducts += ` AND p.is_raw_product = ${pmProducts.i(is_raw_product)}`;
  }

  const liveExpectedQty = 'COALESCE(i.stock, sci.expected_quantity, 0)';
  const liveExpectedBoxes = 'COALESCE(NULLIF(i.stock_boxes, 0), box_totals.total_boxes, 0)';
  const snapshotExpectedQty = 'COALESCE(sci.expected_quantity, 0)';
  const snapshotExpectedBoxes = 'COALESCE(sci.expected_boxes, 0)';

  const expectedQtyExpr = session.is_completed ? snapshotExpectedQty : liveExpectedQty;
  const expectedBoxesExpr = session.is_completed ? snapshotExpectedBoxes : liveExpectedBoxes;

  if (is_difference === true) {
    filtersProducts += ` AND sci.actual_quantity IS DISTINCT FROM ${expectedQtyExpr}`;
  } else if (is_difference === false) {
    filtersProducts += ` AND sci.actual_quantity IS NOT DISTINCT FROM ${expectedQtyExpr}`;
  }

  const limitSql = pmProducts.i(limit);
  const offsetSql = pmProducts.i(offset);
  const storeIdSql = pmProducts.i(store_id);

  let orderClause = 'p.name ASC NULLS LAST';
  if (sort_expected_boxes === 'desc') {
    orderClause = `${expectedBoxesExpr} DESC NULLS LAST, p.name ASC NULLS LAST`;
  } else if (sort_expected_boxes === 'asc') {
    orderClause = `${expectedBoxesExpr} ASC NULLS LAST, p.name ASC NULLS LAST`;
  } else if (sort_expected_quantity === 'desc') {
    orderClause = `${expectedQtyExpr} DESC NULLS LAST, p.name ASC NULLS LAST`;
  } else if (sort_expected_quantity === 'asc') {
    orderClause = `${expectedQtyExpr} ASC NULLS LAST, p.name ASC NULLS LAST`;
  }

  const rateExpr = 'COALESCE(NULLIF(psd.purchase_fifo_rate, 0), psd.purchase_price, 0)';

  const products = await db.queryAll(`
    SELECT
      sci.id,
      sci.stock_count_id,
      sci.product_id,
      ${expectedQtyExpr} AS expected_quantity,
      ${expectedBoxesExpr} AS expected_boxes,
      ${snapshotExpectedQty} AS snapshot_expected_quantity,
      ${snapshotExpectedBoxes} AS snapshot_expected_boxes,
      sci.actual_quantity,
      sci.actual_boxes,
      sci.created_at,
      sci.updated_at,
      COALESCE(variants.items, '[]'::json) AS variants,
      p.name,
      p.model,
      COALESCE(p.meta->>'supplier_code', '') AS short_code,
      pc.name AS category_name,
      ${rateExpr} AS purchase_fifo_rate,
      COALESCE(psd.purchase_price, 0) AS purchase_price
    FROM stock_count_items sci
    LEFT JOIN products p ON sci.product_id = p.id
    LEFT JOIN product_categories pc ON p.category_id = pc.id
    LEFT JOIN inventories i ON i.product_id = sci.product_id AND i.store_id = ${storeIdSql}
    LEFT JOIN product_store_details psd
      ON psd.product_id = sci.product_id AND psd.store_id = ${storeIdSql} AND psd.is_active = true
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(per_size.box_count), 0) AS total_boxes
      FROM (
        SELECT SUM(changes.boxes_change) AS box_count
        FROM (
          SELECT
            it.qty_per_box,
            CASE WHEN it.type = 'in' THEN it.boxes WHEN it.type = 'out' THEN -it.boxes ELSE 0 END AS boxes_change
          FROM inventory_transactions it
          WHERE it.product_id = sci.product_id
            AND it.store_id = ${storeIdSql}
            AND it.qty_per_box > 0
            AND it.boxes > 0
          UNION ALL
          SELECT
            ti.box_quantity::int AS qty_per_box,
            CASE
              WHEN t.type IN ('purchase', 'sale_return', 'stock_receive') THEN ti.box::int
              WHEN t.type IN ('sale', 'purchase_return', 'stock_send') THEN -ti.box::int
              ELSE 0
            END AS boxes_change
          FROM transaction_items ti
          INNER JOIN transactions t ON t.id = ti.transaction_id
          WHERE ti.product_id = sci.product_id
            AND t.store_id = ${storeIdSql}
            AND ti.box_quantity > 0
            AND ti.box > 0
            AND t.type IN (
              'purchase', 'sale', 'purchase_return', 'sale_return', 'stock_receive', 'stock_send'
            )
        ) changes
        GROUP BY changes.qty_per_box
        HAVING SUM(changes.boxes_change) > 0
      ) per_size
    ) box_totals ON TRUE
    LEFT JOIN LATERAL (
      SELECT json_agg(
        json_build_object(
          'id', v.id,
          'qty_per_box', v.qty_per_box,
          'expected_boxes', v.expected_boxes,
          'scanned_boxes', v.scanned_boxes
        ) ORDER BY v.qty_per_box ASC
      ) AS items
      FROM stock_count_item_variants v
      WHERE v.stock_count_item_id = sci.id
    ) variants ON TRUE
    WHERE ${whereStockCountProducts}
    ${filtersProducts}
    ORDER BY ${orderClause}
    LIMIT ${limitSql} OFFSET ${offsetSql}
  `, pmProducts.values);

  const pmTotal = Database.parameter();
  const whereStockCountTotal = `sci.stock_count_id = ${pmTotal.i(stock_count_id)}`;
  let filtersTotal = '';
  if (category_id) filtersTotal += ` AND p.category_id = ${pmTotal.i(category_id)}`;
  if (variant) filtersTotal += ` AND COALESCE(p.variant, p.meta->>'variant') = ${pmTotal.i(variant)}`;
  if (search) {
    const searchParam = pmTotal.i(search);
    filtersTotal += ` AND (
      p.name ILIKE '%' || ${searchParam} || '%'
      OR COALESCE(p.model, '') ILIKE '%' || ${searchParam} || '%'
      OR COALESCE(p.meta->>'supplier_code', '') ILIKE '%' || ${searchParam} || '%'
    )`;
  }
  if (is_raw_product !== undefined) {
    filtersTotal += ` AND p.is_raw_product = ${pmTotal.i(is_raw_product)}`;
  }
  if (is_difference === true) {
    filtersTotal += ` AND sci.actual_quantity IS DISTINCT FROM ${session.is_completed ? snapshotExpectedQty : liveExpectedQty}`;
  } else if (is_difference === false) {
    filtersTotal += ` AND sci.actual_quantity IS NOT DISTINCT FROM ${session.is_completed ? snapshotExpectedQty : liveExpectedQty}`;
  }

  const totalProducts = await db.queryOne(`
    SELECT COUNT(*)::int as count
    FROM stock_count_items sci
    LEFT JOIN products p ON sci.product_id = p.id
    LEFT JOIN inventories i ON i.product_id = sci.product_id AND i.store_id = ${pmTotal.i(store_id)}
    WHERE ${whereStockCountTotal}
    ${filtersTotal}
  `, pmTotal.values);

  const enrichedProducts = session.is_completed
    ? products.map((row) => {
      const pnl = linePnL({
        expected_quantity: row.snapshot_expected_quantity,
        expected_boxes: row.snapshot_expected_boxes,
        actual_quantity: row.actual_quantity,
        actual_boxes: row.actual_boxes,
        purchase_fifo_rate: row.purchase_fifo_rate,
        purchase_price: row.purchase_price,
      });
      return { ...row, ...pnl };
    })
    : products;

  res.status(200).json({
    products: enrichedProducts,
    total: totalProducts.count,
    session: {
      id: session.id,
      is_completed: session.is_completed,
      completed_at: session.completed_at,
      profit_loss_total: session.profit_loss_total,
      date: session.date,
    },
  });
};
