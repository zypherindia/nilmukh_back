const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const Database = require('@/service/database');
const { updateProductPrices } = require('@/components/purchaseRequest/purchaseRequestApprove.service');

exports.validationSchema = {
  params: Joi.object({
    transaction_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    items: Joi.array().items(Joi.object({
      product_id: Schema.uuid().required(),
      purchase_price: Joi.number().min(0).optional(),
      wholes_saller_price: Joi.number().min(0).required(),
      retailer_price: Joi.number().min(0).required(),
      resailer_price: Joi.number().min(0).required(),
    })).min(1).required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { transaction_id } = req.params;
  const { items } = req.body;
  const db = await Database.getConnection();

  try {
    const tx = await db.queryOne(
      `SELECT id, store_id, type FROM transactions WHERE id = $1 AND is_deleted = FALSE`,
      [transaction_id],
    );
    if (!tx) throw new ServerError('NOT_FOUND', 'Transaction not found');
    if (tx.type !== 'purchase' && tx.type !== 'stock_receive') {
      throw new ServerError('ERROR', 'Only purchase / stock receive bills can update product prices here');
    }

    req.user.permissionCheck(tx.store_id, 'transaction.update');
    await updateProductPrices(db, tx.store_id, items, req.user.id);
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
