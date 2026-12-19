const Joi = require('joi');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;

  const db = await Database.getConnection();

  try {
    const existingTransaction = await db.queryOne(
      'SELECT id, store_id, type, stock_transfer_id, is_deleted FROM transactions WHERE id = $1',
      [transaction_id],
    );
    if (!existingTransaction) throw new ServerError('NOT_FOUND', 'Transaction not found');
    if (existingTransaction.is_deleted) throw new ServerError('NOT_FOUND', 'Transaction not found');

    req.user.permissionCheck(existingTransaction.store_id, 'transaction.delete');

    if (existingTransaction.type === 'stock_receive') {
      throw new ServerError('ERROR', 'You are not allowed to delete stock receive transaction');
    }

    if (existingTransaction.type === 'stock_send' && existingTransaction.stock_transfer_id) {
      const stockTransfer = await db.queryOne(
        `SELECT status, purchase_transaction_id
         FROM stock_transfers
         WHERE id = $1`,
        [existingTransaction.stock_transfer_id],
      );
      if (stockTransfer?.status === 'completed' || stockTransfer?.purchase_transaction_id) {
        throw new ServerError('ERROR', 'Cannot delete transaction linked to a completed stock transfer');
      }
    }

    try {
      await db.query('BEGIN');
      await db.query(
        `
          UPDATE transactions
          SET is_deleted = TRUE
          WHERE id = $1 AND is_deleted = FALSE
        `,
        [transaction_id],
      );
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
