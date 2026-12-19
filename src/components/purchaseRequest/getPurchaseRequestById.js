const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { enrichSupplierItemsOldPrice } = require('@/components/purchaseRequest/supplierTransactionLinePrice');

// Get Supplier Bill

exports.validationSchema = {
  params: Joi.object({
    purchase_request_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { purchase_request_id } = req.params;

  const bill = await db.queryOne(`
    SELECT
      st.*,
      json_build_object(
        'id', p.id,
        'name', p.name,
        'phone_number', p.phone_number,
        'address', p.address,
        'balance', p.balance
      ) AS party,
      CASE WHEN u.id IS NULL THEN NULL ELSE
        json_build_object(
          'id', u.id,
          'name', u.name,
          'phone_number', u.phone_number
        )
      END AS created_by,
      CASE WHEN u2.id IS NULL THEN NULL ELSE
        json_build_object(
          'id', u2.id,
          'name', u2.name,
          'phone_number', u2.phone_number
        )
      END AS updated_by
    FROM supplier_transactions st
    LEFT JOIN parties p ON p.id = st.party_id
    LEFT JOIN users u ON u.id = st.created_by
    LEFT JOIN users u2 ON u2.id = st.updated_by
    WHERE st.id = $1
  `, [purchase_request_id]);

  if (!bill) throw new ServerError('NOT_FOUND', 'Bill not found');

  bill.items = await db.queryAll(`
    SELECT
      sti.*,
      json_build_object(
        'id', pr.id,
        'name', pr.name,
        'price', COALESCE(psd.price, 0),
        'purchase_price', COALESCE(psd.purchase_price, 0),
        'wholes_saller_price', COALESCE(psd.wholes_saller_price, 0),
        'retailer_price', COALESCE(psd.retailer_price, psd.price, 0),
        'resailer_price', COALESCE(psd.resailer_price, 0),
        'images', (
          SELECT COALESCE(array_agg(
            json_build_object(
              'id', pi.id,
              'image', pi.image,
              'is_primary', pi.is_primary
            )
          ), '{}')
          FROM product_images pi
          WHERE pi.product_id = pr.id
        )
      ) AS product,
      CASE WHEN bc.id IS NULL THEN NULL ELSE
        json_build_object(
          'id', bc.id,
          'code', bc.code,
          'quantity', bc.quantity
        )
      END AS barcode
    FROM supplier_transaction_items sti
    INNER JOIN supplier_transactions st ON st.id = sti.transaction_id
    LEFT JOIN products pr ON pr.id = sti.product_id
    LEFT JOIN product_store_details psd ON psd.product_id = pr.id AND psd.store_id = st.store_id
    LEFT JOIN barcodes bc ON bc.id = sti.barcode_id
    WHERE sti.transaction_id = $1
  `, [purchase_request_id]);

  bill.items = await enrichSupplierItemsOldPrice(db, bill, bill.items);

  if (bill.status === 'approved' && bill.purchanse_transaction_id) {
    bill.purchase_items = await db.queryAll(`
      SELECT
        ti.id AS transaction_item_id,
        ti.product_id,
        ti.box,
        ti.box_quantity,
        ti.total_quantity,
        ti.is_printed,
        ti.barcode_id,
        p.name AS product_name,
        pc.name AS category_name,
        json_build_object(
          'name', p.name,
          'meta', p.meta,
          'wholes_saller_price', COALESCE(psd.wholes_saller_price, 0),
          'category', CASE WHEN pc.id IS NULL THEN NULL ELSE json_build_object('name', pc.name) END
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
            'qty_per_box', bc.qty_per_box
          )
        END AS barcode
      FROM transaction_items ti
      INNER JOIN products p ON p.id = ti.product_id
      LEFT JOIN product_categories pc ON pc.id = p.category_id
      LEFT JOIN product_store_details psd ON psd.product_id = ti.product_id AND psd.store_id = $2
      LEFT JOIN barcodes bc ON bc.id = ti.barcode_id
      WHERE ti.transaction_id = $1
      ORDER BY p.name ASC
    `, [bill.purchanse_transaction_id, bill.store_id]);
  } else {
    bill.purchase_items = [];
  }

  return res.status(200).json(bill);
};
