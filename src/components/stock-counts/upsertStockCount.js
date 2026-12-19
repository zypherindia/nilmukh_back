const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  applyVariantChange,
  getStockCountItem,
} = require('@/components/stock-counts/stockCountVariant.service');

exports.validationSchema = {
  body: Joi.object({
    product_id: Schema.uuid().required(),
    action: Joi.string().valid('add', 'deduct', 'set').optional(),
    qty_per_box: Joi.number().min(0).optional().default(0),
    boxes: Joi.when('action', {
      is: Joi.valid('add', 'deduct'),
      then: Joi.number().greater(0).required(),
      otherwise: Joi.number().min(0).optional(),
    }),
    actual_quantity: Joi.number().optional(),
    actual_boxes: Joi.number().optional(),
  }),
  params: Joi.object({
    store_id: Schema.uuid().required(),
    stock_count_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const {
    product_id,
    action,
    qty_per_box,
    boxes,
    actual_quantity,
    actual_boxes,
  } = req.body;
  const { stock_count_id } = req.params;

  const session = await db.queryOne(
    'SELECT id FROM stock_counts WHERE id = $1 AND is_completed = false',
    [stock_count_id],
  );
  if (!session) throw new ServerError('NOT_FOUND', 'Stock count not found or already completed');

  try {
    await db.query('BEGIN');

    if (action === 'add' || action === 'deduct') {
      const variants = await applyVariantChange(db, {
        stockCountId: stock_count_id,
        productId: product_id,
        qtyPerBox: qty_per_box ?? 0,
        boxes,
        action,
      });
      await db.query('COMMIT');
      res.status(200).json({ variants });
      return;
    }

    const item = await getStockCountItem(db, stock_count_id, product_id);
    if (!item) throw new ServerError('NOT_FOUND', 'Stock count line not found');

    if (actual_boxes !== undefined) {
      await db.query(
        `
          UPDATE stock_count_items
          SET actual_quantity = $1, actual_boxes = $4, updated_at = NOW()
          WHERE stock_count_id = $2 AND product_id = $3
        `,
        [actual_quantity, stock_count_id, product_id, actual_boxes],
      );
    } else {
      await db.query(
        `
          UPDATE stock_count_items
          SET actual_quantity = $1, updated_at = NOW()
          WHERE stock_count_id = $2 AND product_id = $3
        `,
        [actual_quantity, stock_count_id, product_id],
      );
    }

    await db.query('COMMIT');
    res.status(204).end();
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
};
