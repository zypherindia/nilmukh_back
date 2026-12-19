const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { generateBarcodeForItem } = require('@/components/purchaseRequest/purchaseRequestApprove.service');

exports.validationSchema = {
  body: Joi.object({
    product_id: Schema.uuid().required(),
    store_id: Schema.uuid().optional(),
    quantity: Joi.number().greater(0).optional(),
    code: Joi.string().pattern(/^[A-Za-z0-9]+$/).min(1).max(6).optional(),
    qty_per_box: Joi.number().min(0).optional().default(0),
    boxes: Joi.number().min(0).optional().default(0),
    transaction_item_id: Schema.uuid().optional(),
    price_type: Joi.string().valid('wholes_seller', 'retailer', 'reseller').optional().default('wholes_seller'),
  }),
};

exports.controller = async (req, res, next) => {
  const {
    product_id,
    store_id,
    quantity,
    code,
    qty_per_box = 0,
    boxes = 0,
    transaction_item_id,
    price_type = 'wholes_seller',
  } = req.body;

  let finalBoxes = Number(boxes) || 0;
  let finalQtyPerBox = Number(qty_per_box) || 0;
  let finalQty = Number(quantity || 0);
  if (finalBoxes > 0 && finalQtyPerBox > 0) {
    finalQty = finalBoxes * finalQtyPerBox;
  } else if (finalQty > 0 && finalBoxes <= 0) {
    finalBoxes = 1;
    finalQtyPerBox = finalQty;
  }

  const db = await Database.getConnection();

  try {
    if (store_id) {
      req.user.permissionCheck(store_id, 'product.update');
    }

    let reuseExisting = false;
    let forceNew = false;
    if (transaction_item_id) {
      const line = await db.queryOne(`
        SELECT t.type, COALESCE(s.is_ecommarce, false) AS is_ecommarce
        FROM transaction_items ti
        INNER JOIN transactions t ON t.id = ti.transaction_id
        INNER JOIN stores s ON s.id = t.store_id
        WHERE ti.id = $1
      `, [transaction_item_id]);
      const isStockReceive = line?.type === 'stock_receive';
      const isEcommerce = Boolean(line?.is_ecommarce);
      forceNew = isStockReceive && isEcommerce;
      reuseExisting = isStockReceive && !isEcommerce;
    }

    const barcode = await generateBarcodeForItem(db, req.user.id, {
      product_id,
      transaction_item_id,
      boxes: finalBoxes,
      qty_per_box: finalQtyPerBox,
      code,
      price_type,
      reuse_existing: reuseExisting,
      force_new: forceNew,
    });
    res.status(200).json(barcode);
  } catch (error) {
    if (error?.code === '23505') {
      throw new ServerError('INVALID_DATA', 'Barcode already exists');
    }
    throw error;
  } finally {
    db.release();
  }
};
