const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { generateBarcodeForItem } = require('./purchaseRequestApprove.service');

exports.validationSchema = {
  params: Joi.object({
    purchase_request_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    items: Joi.array().items(Joi.object({
      transaction_item_id: Schema.uuid().required(),
      boxes: Joi.number().min(1).required(),
      qty_per_box: Joi.number().min(1).required(),
      code: Joi.string().pattern(/^[A-Za-z0-9]+$/).min(1).max(6).optional(),
      price_type: Joi.string().valid('wholes_seller', 'retailer', 'reseller').optional().default('wholes_seller'),
    })).min(1).required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { purchase_request_id } = req.params;
  const { items } = req.body;

  const bill = await db.queryOne(
    `SELECT id, store_id, status, purchanse_transaction_id
     FROM supplier_transactions WHERE id = $1`,
    [purchase_request_id],
  );
  if (!bill) throw new ServerError('NOT_FOUND', 'Purchase request not found');
  if (bill.status !== 'approved' || !bill.purchanse_transaction_id) {
    throw new ServerError('ERROR', 'Purchase bill must be approved before barcode generation');
  }

  req.user.permissionCheck(bill.store_id, 'transaction.update');

  const created = [];
  for (const row of items) {
    const priceType = row.price_type || 'wholes_seller';
    const line = await db.queryOne(`
      SELECT
        ti.id,
        ti.product_id,
        ti.barcode_id,
        b.id AS active_barcode_id,
        COALESCE(b.price_type, 'wholes_seller') AS barcode_price_type
      FROM transaction_items ti
      LEFT JOIN barcodes b ON b.id = ti.barcode_id
      WHERE ti.id = $1 AND ti.transaction_id = $2
    `, [row.transaction_item_id, bill.purchanse_transaction_id]);

    if (!line) throw new ServerError('NOT_FOUND', 'Transaction item not found');
    // Same price type already linked → skip create; different price type gets its own barcode.
    if (line.active_barcode_id && line.barcode_price_type === priceType) {
      throw new ServerError('ERROR', 'Barcode already generated for one or more selected items');
    }
    if (line.barcode_id && !line.active_barcode_id) {
      await db.query(
        'UPDATE transaction_items SET barcode_id = NULL, is_printed = false WHERE id = $1',
        [line.id],
      );
    }

    const barcode = await generateBarcodeForItem(db, req.user.id, {
      product_id: line.product_id,
      transaction_item_id: line.id,
      boxes: row.boxes,
      qty_per_box: row.qty_per_box,
      code: row.code,
      price_type: priceType,
    });
    created.push(barcode);
  }

  return res.status(200).json({ barcodes: created });
};
