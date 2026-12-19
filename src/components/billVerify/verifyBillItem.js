const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { lineTotal } = require('./billVerify.service');
const { oldPriceOnRateEdit } = require('@/components/transaction/transactionLinePrice');
const { excludeDeletedParty } = require('@/utils/partyActive');

exports.validationSchema = {
  params: Joi.object({
    transaction_item_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    rate: Joi.number().min(0).required(),
    /** Boxes to add for this scan (from barcode.boxes). Defaults to 1. */
    scan_boxes: Joi.number().integer().min(1).optional().default(1),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_item_id } = req.params;
  const { rate, scan_boxes: scanBoxes = 1 } = req.body;
  const boxesToAdd = Math.max(1, Math.floor(Number(scanBoxes) || 1));

  const db = await Database.getConnection();

  try {
    const row = await db.queryOne(`
      SELECT
        ti.id,
        ti.rate,
        ti.old_price,
        ti.box,
        ti.box_quantity,
        ti.discount,
        t.id AS transaction_id,
        t.store_id,
        t.bill_verified_at
      FROM transaction_items ti
      JOIN transactions t ON t.id = ti.transaction_id
      WHERE ti.id = $1 AND t.is_deleted = FALSE
      ${excludeDeletedParty('t.party_id')}
    `, [transaction_item_id]);

    if (!row) throw new ServerError('NOT_FOUND', 'Bill item not found');
    if (row.bill_verified_at) {
      throw new ServerError('INVALID_DATA', 'Bill is already verified');
    }

    req.user.permissionCheck(row.store_id, 'bill.verify.update');

    const total = lineTotal(rate, row.discount, row.box, row.box_quantity);
    const old_price = oldPriceOnRateEdit(row.rate, rate, row.old_price);

    const item = await db.queryOne(`
      UPDATE transaction_items
      SET 
        verified_boxes = COALESCE(verified_boxes, 0) + $5,
        rate = $1, 
        total = $2, 
        old_price = $3, 
        is_verified = ((COALESCE(verified_boxes, 0) + $5) >= box)
      WHERE id = $4
      RETURNING
        id,
        product_id,
        box,
        box_quantity,
        total_quantity,
        rate,
        old_price,
        discount,
        total,
        is_verified,
        verified_boxes
    `, [rate, total, old_price, transaction_item_id, boxesToAdd]);

    res.status(200).json(item);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
