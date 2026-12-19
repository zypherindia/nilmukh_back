const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { unitSelectSql } = require('./productUnit.helper');

// get Products

exports.validationSchema = {
  params: Joi.object({
    product_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { product_id } = req.params;
  const { store_id } = req.customQuery;
  req.user.permissionCheck(store_id, 'product.read');
  const db = await Database.getConnection();

  try {
    const product = await db.queryOne(`
        SELECT
          p.*,
          psd.store_id,
          psd.purchase_price,
          psd.purchase_fifo_rate,
          psd.currency_rate,
          psd.price,
          psd.wholes_saller_price,
          psd.retailer_price,
          psd.resailer_price,
          psd.is_active AS store_detail_active,
          psd.show_on_web,
          json_build_object(
            'id', pc.id,
            'name', pc.name,
            'prefix', pc.prefix
          ) AS category,
          json_build_object(
            'id', spc.id,
            'name', spc.name,
            'prefix', spc.prefix
          ) AS sub_category,
          (${unitSelectSql}) AS unit,

          (
            SELECT
              COALESCE(array_agg(
                json_build_object(
                  'stock', COALESCE(i.stock, 0),
                  'stock_boxes', COALESCE(i.stock_boxes, 0),
                  'booked', COALESCE(i.booked, 0),
                  'min_stock', COALESCE(i.min_stock, 0),
                  'location', i.location,
                  'max_quantity', i.max_quantity,
                  'max_order_quantity_percent', i.max_order_quantity_percent,
                  'boxes', (
                    SELECT COALESCE(json_agg(json_build_object('qty_per_box', t.qty_per_box, 'box_count', t.box_count) ORDER BY t.qty_per_box ASC), '[]'::json)
                    FROM (
                      SELECT
                        qty_per_box,
                        SUM(boxes_change) as box_count
                      FROM (
                        SELECT qty_per_box, CASE WHEN type = 'in' THEN boxes WHEN type = 'out' THEN -boxes ELSE 0 END as boxes_change
                        FROM inventory_transactions
                        WHERE store_id = s.id AND product_id = p.id AND qty_per_box > 0 AND boxes > 0
                        UNION ALL
                        SELECT ti.box_quantity::int as qty_per_box,
                          CASE
                            WHEN t.type IN ('purchase', 'sale_return', 'stock_receive') THEN ti.box::int
                            WHEN t.type IN ('sale', 'purchase_return', 'stock_send') THEN -ti.box::int
                            ELSE 0
                          END as boxes_change
                        FROM transaction_items ti
                        JOIN transactions t ON t.id = ti.transaction_id
                        WHERE t.store_id = s.id AND ti.product_id = p.id AND ti.box_quantity > 0 AND ti.box > 0 AND t.type IN ('purchase', 'sale', 'purchase_return', 'sale_return', 'stock_receive', 'stock_send')
                      ) all_boxes
                      GROUP BY qty_per_box
                      HAVING SUM(boxes_change) > 0
                    ) t
                  ),
                  'store', json_build_object(
                    'id', s.id,
                    'name', s.name,
                    'address', s.address
                  )
                )
              ), '{}') as stores
            FROM stores s
            LEFT JOIN inventories i ON i.store_id = s.id AND i.product_id = p.id
          ) as inventories,

          (
            SELECT COALESCE(array_agg(
              json_build_object(
                'id', pi.id,
                'image', pi.image,
                'is_primary', pi.is_primary
              )
            ), '{}')
            FROM product_images pi
            WHERE pi.product_id = p.id
          ) AS images

        FROM products p
        INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $2 AND psd.is_active = true
        LEFT JOIN product_categories pc ON p.category_id = pc.id
        LEFT JOIN product_categories spc ON p.sub_category_id = spc.id
        LEFT JOIN product_units pu ON pu.id = p.unit_id
        WHERE p.id = $1
      `, [product_id, store_id]);

    if (!product) throw new ServerError('NOT_FOUND', 'Product not found');

    res.status(200).json(product);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
