const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

// list inventories

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    category_id: Schema.uuid().optional(),
    sub_category_id: Schema.uuid().optional(),
    limit: Schema.pagination.limit(),
    low_stock: Joi.boolean().optional(),
    out_of_stock: Joi.boolean().optional(),
    in_stock: Joi.boolean().optional(),
    offset: Schema.pagination.offset(),
    search: Joi.string().max(200).allow('').default(''),
    party_id: Schema.uuid().optional(),
    sort_orders: Joi.array().items(Joi.object({
      field: Joi.string().valid('name', 'stock', 'price', 'min_stock').required(),
      order: Joi.string().valid('asc', 'desc').required(),
    })).unique((a, b) => a.field === b.field).default([{ field: 'name', order: 'asc' }]),
    is_raw_product: Joi.boolean(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    category_id, sub_category_id, limit, offset, search, sort_orders,
    low_stock, out_of_stock, in_stock, is_raw_product, party_id,
  } = req.customQuery;

  const db = await Database.getConnection();

  try {

    req.user.permissionCheck(store_id, 'inventory.read');

    const pm = Database.parameter();

    let where = ' TRUE ';
    let orderBy = '';

    where += ` AND psd.store_id = ${pm.i(store_id)} AND psd.is_active = true `;

    if (category_id) where += ` AND p.category_id = ${pm.i(category_id)} `;
    if (sub_category_id) where += ` AND p.sub_category_id = ${pm.i(sub_category_id)} `;
    if (search) {
      const term = `%${search}%`;
      where += ` AND (
        p.name ILIKE ${pm.i(term)}
        OR COALESCE(p.meta->>'supplier_code', '') ILIKE ${pm.i(term)}
        OR COALESCE(p.meta->>'model', '') ILIKE ${pm.i(term)}
      ) `;
    }
    if (low_stock) where += ' AND i.stock < i.min_stock ';
    if (out_of_stock) where += ' AND i.stock = 0 ';
    if (in_stock) where += ' AND i.stock > 0 ';

    if (is_raw_product !== undefined) where += ` AND p.is_raw_product = ${pm.i(is_raw_product)} `;

    if (party_id) {
      where += ` AND EXISTS (
        SELECT 1 FROM parties pa
        WHERE pa.id = ${pm.i(party_id)}
          AND pa.store_id = ${pm.i(store_id)}
          AND (
            pa.type = 'customer'
            OR (
              pa.type = 'supplier'
              AND EXISTS (
                SELECT 1 FROM product_party_price ppp_f
                WHERE ppp_f.party_id = pa.id AND ppp_f.product_id = p.id
              )
            )
            OR pa.type = 'store'
          )
      ) `;
    }

    if (sort_orders && sort_orders.length > 0) {
      orderBy = sort_orders
        .map((order) => {
          if (order.field === 'name') return `p.name ${order.order}`;
          if (order.field === 'stock') return `i.stock ${order.order}`;
          if (order.field === 'price') return `psd.price ${order.order}`;
          if (order.field === 'min_stock') return `i.min_stock ${order.order}`;
          return null;
        })
        .filter(Boolean)
        .join(', ');
    }

    const partyPriceJoin = party_id
      ? `
      LEFT JOIN product_party_price ppp ON ppp.product_id = p.id AND ppp.party_id = ${pm.i(party_id)}
      LEFT JOIN parties pa ON pa.id = ${pm.i(party_id)}
    `
      : '';
    // Same resolution as getBarcode.js (party price → deal type → catalog)
    const dealTypePrice = `
      CASE
        WHEN pa.deal_type = 'reseller' THEN psd.resailer_price
        WHEN pa.deal_type = 'wholes_seller' THEN psd.wholes_saller_price
        WHEN pa.deal_type = 'retailer' THEN psd.retailer_price
        ELSE psd.price
      END`;
    const purchasePriceExpr = party_id
      ? `CASE
          WHEN pa.type = 'supplier' THEN COALESCE(ppp.price, ${dealTypePrice}, psd.price)
          ELSE psd.purchase_price
        END`
      : 'psd.purchase_price';
    const salePriceExpr = party_id
      ? `COALESCE(ppp.price, ${dealTypePrice}, psd.price)`
      : 'psd.price';
    const hasPartyPriceExpr = party_id
      ? '(ppp.id IS NOT NULL)'
      : 'false';
    const partyPriceCol = party_id ? 'ppp.price AS party_price,' : '';

    const inventories = await db.queryAll(`
      SELECT
        p.*,
        ${purchasePriceExpr} AS purchase_price,
        ${hasPartyPriceExpr} AS has_party_price,
        ${partyPriceCol}
        psd.purchase_fifo_rate,
        COALESCE(psd.currency_rate, 1) AS currency_rate,
        ${salePriceExpr} AS price,
        psd.wholes_saller_price,
        psd.retailer_price,
        psd.resailer_price,
        psd.store_id,
        COALESCE(i.stock_boxes, 0) as stock_boxes,
        COALESCE(i.stock, 0) as stock,
        COALESCE(i.booked, 0) as booked,
        GREATEST(COALESCE(i.stock, 0) - COALESCE(i.booked, 0), 0) as available,
        i.min_stock,
        i.location,
        COALESCE(i.max_quantity, 0) as max_quantity,
        COALESCE(inv.total_stock, 0) as total_stock,
        COALESCE(inv.total_stock_boxes, 0) as total_stock_boxes,
        COALESCE(inv.total_booked, 0) as total_booked,
        COALESCE(inv.total_max_quantity, 0) as total_max_quantity,
        COALESCE(ib.box_data, '[]'::json) as boxes,
        json_build_object(
          'id', pc.id,
          'name', pc.name,
          'prefix', pc.prefix
        ) as category,
        json_build_object(
          'id', spc.id,
          'name', spc.name,
          'prefix', spc.prefix
        ) as sub_category
      FROM products p
      INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = ${pm.i(store_id)} AND psd.is_active = true
      ${partyPriceJoin}
      LEFT JOIN product_categories pc ON pc.id = p.category_id
      LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
      LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = ${pm.i(store_id)}
      LEFT JOIN (
        SELECT product_id, SUM(stock) as total_stock, SUM(stock_boxes) as total_stock_boxes, SUM(booked) as total_booked, SUM(COALESCE(max_quantity, 0)) as total_max_quantity
        FROM inventories
        GROUP BY product_id
      ) inv ON inv.product_id = p.id
      LEFT JOIN (
        SELECT
          product_id,
          store_id,
          json_agg(json_build_object('qty_per_box', qty_per_box, 'box_count', box_count) ORDER BY qty_per_box ASC) as box_data
        FROM (
          SELECT
            product_id,
            store_id,
            qty_per_box,
            SUM(boxes_change) as box_count
          FROM (
            SELECT product_id, store_id, qty_per_box, CASE WHEN type = 'in' THEN boxes WHEN type = 'out' THEN -boxes ELSE 0 END as boxes_change
            FROM inventory_transactions
            WHERE qty_per_box > 0 AND boxes > 0
            UNION ALL
            SELECT ti.product_id, t.store_id, ti.box_quantity::int as qty_per_box,
              CASE
                WHEN t.type IN ('purchase', 'sale_return', 'stock_receive') THEN ti.box::int
                WHEN t.type IN ('sale', 'purchase_return', 'stock_send') THEN -ti.box::int
                ELSE 0
              END as boxes_change
            FROM transaction_items ti
            JOIN transactions t ON t.id = ti.transaction_id
            WHERE t.is_deleted = FALSE
              AND ti.box_quantity > 0 AND ti.box > 0 AND t.type IN ('purchase', 'sale', 'purchase_return', 'sale_return', 'stock_receive', 'stock_send')
          ) all_boxes
          GROUP BY product_id, store_id, qty_per_box
          HAVING SUM(boxes_change) > 0
        ) t
        GROUP BY product_id, store_id
      ) ib ON ib.product_id = p.id AND ib.store_id = psd.store_id
      WHERE ${where}
      ORDER BY ${orderBy}
      LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
    `, pm.values);

    res.status(200).json(inventories);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
