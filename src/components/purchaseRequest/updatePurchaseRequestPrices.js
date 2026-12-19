const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { updateProductPrices } = require('./purchaseRequestApprove.service');

exports.validationSchema = {
  params: Joi.object({
    purchase_request_id: Schema.uuid().required(),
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

exports.controller = async (req, res, next, db) => {
  const { purchase_request_id } = req.params;
  const { items } = req.body;

  const bill = await db.queryOne(
    'SELECT id, store_id, status FROM supplier_transactions WHERE id = $1',
    [purchase_request_id],
  );
  if (!bill) throw new ServerError('NOT_FOUND', 'Purchase request not found');
  if (bill.status !== 'approved') {
    throw new ServerError('ERROR', 'Prices can only be updated on approved purchase requests');
  }

  req.user.permissionCheck(bill.store_id, 'transaction.update');
  await updateProductPrices(db, bill.store_id, items, req.user.id);

  return res.status(200).json({ success: true });
};
