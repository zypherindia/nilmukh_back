const Joi = require('joi');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');

// scan barcode

exports.validationSchema = {
  body: Joi.object({
    product_id: Joi.string().guid({ version: 'uuidv4' }).required(),
    code: Joi.string().required(),
    price_type: Joi.string().valid('wholes_seller', 'retailer', 'reseller').optional().default('wholes_seller'),
  }),
};

exports.controller = async (req, res, next) => {
  const { product_id, code, price_type = 'wholes_seller' } = req.body;

  const db = await Database.getConnection();

  try {
    const parts = String(code).trim().split('^');
    if (parts.length !== 2 && parts.length !== 3) {
      throw new ServerError('INVALID_DATA', 'Scanned code format must be BARCODE^QUANTITY or BARCODE^BOXES^QTY_PER_BOX');
    }

    const rawBarcodeCode = String(parts[0]).trim().toUpperCase();
    let barcodeQuantity = 0;
    let boxes = 0;
    let qty_per_box = 0;

    if (parts.length === 3) {
      boxes = Number(parts[1]);
      qty_per_box = Number(parts[2]);
      barcodeQuantity = boxes * qty_per_box;
    } else {
      qty_per_box = Number(parts[1]);
      boxes = 1;
      barcodeQuantity = qty_per_box;
    }

    if (!/^[A-Z0-9]{1,6}$/.test(rawBarcodeCode)) {
      throw new ServerError('INVALID_DATA', 'Invalid barcode code');
    }
    if (!Number.isFinite(barcodeQuantity) || barcodeQuantity <= 0) {
      throw new ServerError('INVALID_DATA', 'Invalid barcode quantity or box configuration');
    }

    const barcode = await db.queryOne(`
      INSERT INTO barcodes (
        product_id, quantity, code, qty_per_box, boxes,
        created_by, updated_by, price_type, is_existing
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
      RETURNING *
      `, [
      product_id,
      barcodeQuantity,
      rawBarcodeCode,
      qty_per_box,
      boxes,
      req.user.id,
      req.user.id,
      price_type,
    ]);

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
