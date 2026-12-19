const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    inventory_transaction_id: Schema.uuid().required(),
  }),
};

/**
 *
 * @param {AppRequest} req
 * @param {DatabaseClient} db
 */
exports.controller = async (req, res, next, db) => {
  const { inventory_transaction_id } = req.params;

  const existingTransaction = await db.queryOne(`
      select * from inventory_transactions it where it.id = $1
    `, [inventory_transaction_id]);

  if (!existingTransaction) throw new ServerError('NOT_FOUND', 'Inventory transaction not found');
  req.user.permissionCheck(existingTransaction.store_id, 'inventory.delete');

  try {

    await db.query('BEGIN');

    await db.query(`
      delete from inventory_transactions where id = $1
    `, [inventory_transaction_id]);

    const boxes = Number(existingTransaction.boxes) || 0;
    const qtyPerBox = Number(existingTransaction.qty_per_box) || 0;
    const perBox = qtyPerBox > 0 ? qtyPerBox : 1;
    const qtyChange = boxes > 0 ? boxes * perBox : Number(existingTransaction.quantity) || 0;
    const boxesChange = boxes > 0 ? boxes : 0;
    const sign = existingTransaction.type === 'in' ? -1 : 1;

    await db.query(`
      update inventories
      set
        stock_boxes = stock_boxes + $1,
        stock = stock + $2
      where store_id = $3 and product_id = $4
    `, [
      sign * boxesChange,
      sign * qtyChange,
      existingTransaction.store_id,
      existingTransaction.product_id,
    ]);

    await db.query('COMMIT');

  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};
