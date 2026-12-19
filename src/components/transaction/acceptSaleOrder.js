const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const TransactionService = require('./transaction.service');

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const db = await Database.getConnection();

  try {
    const transaction = await db.queryOne(
      'SELECT store_id FROM transactions WHERE id = $1 AND is_deleted = FALSE',
      [transaction_id],
    );
    if (!transaction) throw new ServerError('NOT_FOUND', 'Transaction not found');

    req.user.permissionCheck(transaction.store_id, 'transaction.update');

    const updated = await TransactionService.approveSaleOrder(db, transaction_id, req.user.id);
    res.status(200).json(updated);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
