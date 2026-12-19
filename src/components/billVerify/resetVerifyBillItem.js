const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { excludeDeletedParty } = require('@/utils/partyActive');

exports.validationSchema = {
  params: Joi.object({
    transaction_item_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_item_id } = req.params;

  const db = await Database.getConnection();

  try {
    const row = await db.queryOne(`
      SELECT
        ti.id,
        ti.box,
        ti.verified_boxes,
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

    const required = Number(row.box) || 0;
    const scanned = Number(row.verified_boxes) || 0;
    if (scanned <= required) {
      throw new ServerError('INVALID_DATA', 'No extra scan to remove');
    }

    const item = await db.queryOne(`
      UPDATE transaction_items
      SET
        verified_boxes = 0,
        is_verified = FALSE
      WHERE id = $1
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
    `, [transaction_item_id]);

    res.status(200).json(item);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
