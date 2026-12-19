const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { excludeDeletedParty } = require('@/utils/partyActive');

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const db = await Database.getConnection();

  try {
    const bill = await db.queryOne(`
      SELECT
        t.id,
        t.store_id,
        t.bill_verified_at
      FROM transactions t
      WHERE t.id = $1 AND t.is_deleted = FALSE
      ${excludeDeletedParty('t.party_id')}
    `, [transaction_id]);

    if (!bill) throw new ServerError('NOT_FOUND', 'Bill not found');
    if (bill.bill_verified_at) {
      throw new ServerError('INVALID_DATA', 'Bill is already verified');
    }

    req.user.permissionCheck(bill.store_id, 'bill.verify.update');

    const result = await db.query(`
      UPDATE transaction_items
      SET
        verified_boxes = 0,
        is_verified = FALSE
      WHERE transaction_id = $1
        AND (COALESCE(verified_boxes, 0) > 0 OR is_verified = TRUE)
      RETURNING id
    `, [transaction_id]);

    res.status(200).json({
      cleared: result.rowCount || 0,
      item_ids: (result.rows || []).map((r) => r.id),
    });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
