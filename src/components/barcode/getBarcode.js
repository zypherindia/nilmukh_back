const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

// get barcode

exports.validationSchema = {
  params: Joi.object({
    code: Joi.string()
      .trim()
      .max(50)
      .pattern(/^[A-Za-z0-9]+(\^\d+(\^\d+)?)?$/)
      .required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
    party_id: Schema.uuid().optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { code } = req.params;
  const { store_id, party_id } = req.customQuery;
  
  const db = await Database.getConnection();

  try {
    const baseCode = String(code).trim().split('^')[0].trim().toUpperCase();
    if (!/^[A-Z0-9]{1,6}$/.test(baseCode)) {
      throw new ServerError('INVALID_DATA', 'Invalid barcode code');
    }

    const barcode = await db.queryOne(`
      SELECT
        bc.*,
        json_build_object(
          'id', p.id,
          'name', p.name,
          'purchase_price',
            CASE
              WHEN prt.type = 'supplier' THEN
                COALESCE(
                  (
                    SELECT ppp.price
                    FROM product_party_price ppp
                    WHERE ppp.product_id = p.id
                      AND ppp.party_id = $3
                    LIMIT 1
                  ),
                  CASE
                    WHEN bc.price_type = 'reseller' THEN psd.resailer_price
                    WHEN bc.price_type = 'retailer' THEN psd.retailer_price
                    WHEN bc.price_type = 'wholes_seller' THEN psd.wholes_saller_price
                    WHEN prt.deal_type = 'reseller' THEN psd.resailer_price
                    WHEN prt.deal_type = 'wholes_seller' THEN psd.wholes_saller_price
                    WHEN prt.deal_type = 'retailer' THEN psd.retailer_price
                    ELSE psd.price
                  END,
                  psd.price
                )
              ELSE psd.purchase_price
            END,
          'price',
            COALESCE(
              (
                SELECT ppp.price
                FROM product_party_price ppp
                WHERE ppp.product_id = p.id
                  AND ppp.party_id = $3
                LIMIT 1
              ),
              CASE
                WHEN bc.price_type = 'reseller' THEN psd.resailer_price
                WHEN bc.price_type = 'retailer' THEN psd.retailer_price
                WHEN bc.price_type = 'wholes_seller' THEN psd.wholes_saller_price
                WHEN prt.deal_type = 'reseller' THEN psd.resailer_price
                WHEN prt.deal_type = 'wholes_seller' THEN psd.wholes_saller_price
                WHEN prt.deal_type = 'retailer' THEN psd.retailer_price
                ELSE psd.price
              END,
              psd.price
            ),
          'wholes_saller_price', COALESCE(psd.wholes_saller_price, 0),
          'retailer_price', COALESCE(psd.retailer_price, psd.price, 0),
          'resailer_price', COALESCE(psd.resailer_price, 0),
          'supplier_code', COALESCE(p.meta->>'supplier_code', ''),
          'stock', COALESCE(i.stock, 0),
          'min_stock', COALESCE(i.min_stock, 0),
          'location', i.location,
          'category', json_build_object(
            'id', pc.id,
            'name', pc.name,
            'prefix', pc.prefix
          ),
          'sub_category', json_build_object(
            'id', spc.id,
            'name', spc.name,
            'prefix', spc.prefix
          ),
          'inventories', json_build_array(
            json_build_object(
              'store', json_build_object('id', $2::uuid),
              'boxes', COALESCE(inv_boxes.box_data, '[]'::json)
            )
          ),
          'images', (
            SELECT COALESCE(array_agg(
              json_build_object(
                'id', pi.id,
                'image', pi.image,
                'is_primary', pi.is_primary
              )
            ), '{}')
            FROM product_images pi
            WHERE pi.product_id = p.id
          )
        ) as product
      FROM barcodes bc
      LEFT JOIN products p ON p.id = bc.product_id
      LEFT JOIN product_categories pc ON pc.id = p.category_id
      LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
      LEFT JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $2 AND psd.is_active = true
      LEFT JOIN parties prt ON prt.id = $3
      LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = $2
      LEFT JOIN LATERAL (
        SELECT json_agg(
          json_build_object('qty_per_box', qty_per_box, 'box_count', box_count)
          ORDER BY qty_per_box ASC
        ) AS box_data
        FROM (
          SELECT qty_per_box, SUM(boxes_change) AS box_count
          FROM (
            SELECT
              it.product_id,
              it.store_id,
              it.qty_per_box,
              CASE
                WHEN it.type = 'in' THEN it.boxes
                WHEN it.type = 'out' THEN -it.boxes
                ELSE 0
              END AS boxes_change
            FROM inventory_transactions it
            WHERE it.product_id = p.id
              AND it.store_id = $2
              AND it.qty_per_box > 0
              AND it.boxes > 0
            UNION ALL
            SELECT
              ti.product_id,
              t.store_id,
              ti.box_quantity::int AS qty_per_box,
              CASE
                WHEN t.type IN ('purchase', 'sale_return', 'stock_receive') THEN ti.box::int
                WHEN t.type IN ('sale', 'purchase_return', 'stock_send') THEN -ti.box::int
                ELSE 0
              END AS boxes_change
            FROM transaction_items ti
            JOIN transactions t ON t.id = ti.transaction_id
            WHERE ti.product_id = p.id
              AND t.store_id = $2
              AND ti.box_quantity > 0
              AND ti.box > 0
              AND t.type IN (
                'purchase', 'sale', 'purchase_return', 'sale_return',
                'stock_receive', 'stock_send'
              )
          ) all_boxes
          GROUP BY qty_per_box
          HAVING SUM(boxes_change) > 0
        ) grouped
      ) inv_boxes ON true
      WHERE bc.code = $1
    `, [baseCode, store_id, party_id || null]);



    if (!barcode) throw new ServerError('NOT_FOUND', 'Barcode not found');
    req.user.permissionCheck(store_id, 'inventory.read');

   const ecomBlock = await db.queryOne(`
      SELECT 1
      FROM stores s
      WHERE s.id = $2
        AND COALESCE(s.is_ecommarce, false) = true
        AND NOT EXISTS (
          SELECT 1 FROM transaction_items ti
          JOIN transactions t ON t.id = ti.transaction_id
          WHERE ti.barcode_id = $1 AND t.store_id = $2 AND t.is_deleted = FALSE
            AND t.type IN ('purchase', 'stock_receive')
        )
        AND EXISTS (
          SELECT 1 FROM transaction_items ti WHERE ti.barcode_id = $1
        )
    `, [barcode.id, store_id]);
    if (ecomBlock) {
      throw new ServerError(
        'INVALID_DATA',
        'Transferred barcode cannot be used here. Generate a new barcode for this ecommerce store.',
      );
    }

    if (party_id) {
      const party = await db.queryOne(
        'SELECT type, code FROM parties WHERE id = $1 AND store_id = $2',
        [party_id, store_id],
      );
      if (party?.type === 'supplier') {
        const attached = await db.queryOne(
          `
            SELECT 1
            FROM product_party_price
            WHERE party_id = $1 AND product_id = $2
          `,
          [party_id, barcode.product?.id],
        );
        if (!attached) {
          throw new ServerError('INVALID_DATA', 'Product is not linked to this supplier');
        }
      }
    }

    res.status(200).json(barcode);

  } finally {
    db.release();
  }
};
