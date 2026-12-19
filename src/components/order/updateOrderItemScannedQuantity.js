const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    order_item_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    scanned_quantity: Joi.number().min(0).required(),
    scanned_box: Joi.number().min(0).optional(),
    scanned_breakup: Joi.array()
      .items(
        Joi.object({
          upp: Joi.number().min(0).required(),
          boxes: Joi.number().min(0).required(),
        }),
      )
      .optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { order_item_id } = req.params;
  const { scanned_quantity, scanned_box, scanned_breakup } = req.body;

  const db = await Database.getConnection();

  try {
    const orderItemColumns = await db.queryAll(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'order_items'
    `);
    const hasScannedBox = orderItemColumns.some((row) => row.column_name === 'scanned_box');
    const hasScannedBreakup = orderItemColumns.some((row) => row.column_name === 'scanned_breakup');

    const orderItem = await db.queryOne(`
      SELECT
        oi.id,
        oi.box,
        oi.box_quantity,
        oi.total_quantity,
        oi.order_id,
        o.store_id
      FROM order_items oi
      LEFT JOIN orders o ON o.id = oi.order_id
      WHERE oi.id = $1
    `, [order_item_id]);

    if (!orderItem) throw new ServerError('NOT_FOUND', 'Order item not found');

    req.user.permissionCheck(orderItem.store_id, 'transaction.update');

    const boxQuantity = Number(orderItem.box_quantity) || 0;
    const normalizedPieces = Number(scanned_quantity) || 0;
    const normalizedBoxes = scanned_box !== undefined
      ? Number(scanned_box) || 0
      : (boxQuantity > 0 ? normalizedPieces / boxQuantity : 0);

    const updateFields = [];
    const updateValues = [];

    // $1
    updateFields.push(`scanned_quantity = $${updateValues.length + 1}`);
    updateValues.push(normalizedPieces);

    if (hasScannedBox) {
      updateFields.push(`scanned_box = $${updateValues.length + 1}`);
      updateValues.push(normalizedBoxes);
    }

    if (hasScannedBreakup && scanned_breakup !== undefined) {
      updateFields.push(`scanned_breakup = $${updateValues.length + 1}::jsonb`);
      updateValues.push(JSON.stringify(scanned_breakup));
    }

    updateFields.push('updated_at = NOW()');

    updateValues.push(order_item_id);

    const updatedItem = await db.queryOne(`
      UPDATE order_items
      SET ${updateFields.join(', ')}
      WHERE id = $${updateValues.length}
      RETURNING
        id,
        order_id,
        product_id,
        box,
        box_quantity,
        total_quantity AS quantity,
        scanned_quantity,
        ${hasScannedBox ? 'scanned_box' : '0::numeric AS scanned_box'},
        ${hasScannedBreakup ? "COALESCE(scanned_breakup, '[]'::jsonb) AS scanned_breakup" : "'[]'::jsonb AS scanned_breakup"}
    `, updateValues);

    res.status(200).json(updatedItem);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
