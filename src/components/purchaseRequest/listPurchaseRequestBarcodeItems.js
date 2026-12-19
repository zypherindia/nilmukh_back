const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    purchase_request_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    price_type: Joi.string()
      .valid('wholes_seller', 'retailer', 'reseller')
      .optional()
      .default('wholes_seller'),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { purchase_request_id } = req.params;
  const priceType = req.query.price_type || 'wholes_seller';

  const bill = await db.queryOne(
    `SELECT id, store_id, status, purchanse_transaction_id
     FROM supplier_transactions WHERE id = $1`,
    [purchase_request_id],
  );
  if (!bill) throw new ServerError('NOT_FOUND', 'Purchase request not found');
  if (bill.status !== 'approved' || !bill.purchanse_transaction_id) {
    throw new ServerError('ERROR', 'Purchase bill must be approved before barcode generation');
  }

  req.user.permissionCheck(bill.store_id, 'transaction.read');

  const items = await db.queryAll(`
    SELECT
      ti.id AS transaction_item_id,
      ti.product_id,
      ti.box,
      ti.box_quantity,
      ti.total_quantity,
      ti.rate,
      ti.old_price,
      ti.is_printed,
      ti.barcode_id,
      p.name AS product_name,
      pc.name AS category_name,
      COALESCE(pc.prefix, spc.prefix) AS category_prefix,
      spc.name AS sub_category_name,
      spc.prefix AS sub_category_prefix,
      json_build_object(
        'name', p.name,
        'meta', p.meta,
        'wholes_saller_price', COALESCE(psd.wholes_saller_price, 0),
        'retailer_price', COALESCE(psd.retailer_price, psd.price, 0),
        'resailer_price', COALESCE(psd.resailer_price, 0),
        'category', CASE
          WHEN pc.id IS NULL AND spc.id IS NULL THEN NULL
          ELSE json_build_object(
            'name', COALESCE(pc.name, spc.name),
            'prefix', COALESCE(pc.prefix, spc.prefix)
          )
        END,
        'sub_category', CASE
          WHEN spc.id IS NULL THEN NULL
          ELSE json_build_object('name', spc.name, 'prefix', spc.prefix)
        END
      ) AS product,
      COALESCE(psd.purchase_price, 0) AS purchase_price,
      COALESCE(psd.wholes_saller_price, 0) AS wholes_saller_price,
      COALESCE(psd.retailer_price, psd.price, 0) AS retailer_price,
      COALESCE(psd.resailer_price, 0) AS resailer_price,
      CASE WHEN bc.id IS NULL THEN NULL ELSE
        json_build_object(
          'id', bc.id,
          'code', bc.code,
          'quantity', bc.quantity,
          'boxes', bc.boxes,
          'qty_per_box', bc.qty_per_box,
          'price_type', bc.price_type,
          'created_at', bc.created_at,
          'is_existing', bc.is_existing
        )
      END AS barcode
    FROM transaction_items ti
    INNER JOIN products p ON p.id = ti.product_id
    LEFT JOIN product_categories pc ON pc.id = p.category_id
    LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
    LEFT JOIN product_store_details psd ON psd.product_id = ti.product_id AND psd.store_id = $2
    LEFT JOIN LATERAL (
      SELECT b.id, b.code, b.quantity, b.boxes, b.qty_per_box, b.price_type, b.created_at, b.is_existing
      FROM barcodes b
      WHERE b.product_id = ti.product_id
        AND b.boxes = 1
        AND b.qty_per_box = ti.box_quantity
        AND COALESCE(b.price_type, 'wholes_seller') = $3
      ORDER BY (b.id IS NOT DISTINCT FROM ti.barcode_id) DESC, b.created_at DESC
      LIMIT 1
    ) bc ON true
    WHERE ti.transaction_id = $1
    ORDER BY ti.line_serial NULLS LAST, ti.id ASC
  `, [bill.purchanse_transaction_id, bill.store_id, priceType]);

  return res.status(200).json({ items, price_type: priceType });
};
