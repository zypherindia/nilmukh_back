const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const OrderService = require('./order.service');

const billProductSchema = Joi.object({
  id: Schema.uuid().required(),
  barcode_id: Schema.uuid().allow(null).optional(),
  box: Joi.number().greater(0).required(),
  box_quantity: Joi.number().greater(0).required(),
  rate: Joi.number().min(0).required(),
  old_price: Joi.number().min(0).allow(null).optional(),
  discount: Joi.number().min(0).max(100).default(0),
  remark: Joi.string().max(1000).allow(''),
});

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    party_id: Schema.uuid().optional(),
    products: Joi.array().items(billProductSchema).min(1).optional(),
    additional_charges: Joi.array().items(Joi.object({
      name: Joi.string().required(),
      amount: Joi.number().min(0).required(),
    })).max(5).optional(),
    discount: Joi.number().min(0).max(100).optional(),
    cash_discount: Joi.number().min(0).optional(),
    tax: Joi.number().min(0).optional(),
    remark: Joi.string().max(1000).allow('').optional(),
    date: Joi.date().iso().optional(),
    scanned_by: Schema.uuid().allow(null).optional(),
  }).optional(),
};

exports.controller = async (req, res, next) => {
  const { order_id } = req.params;

  const db = await Database.getConnection();

  try {
    // write join query to get order with items and transactions
    const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [order_id]);

    req.user.permissionCheck(order.store_id, 'transaction.update');

    try {
      await db.query('BEGIN');

      const billOverride = req.body?.products?.length ? req.body : null;
      const result = await OrderService.generateSaleBill(db, order, req.user.id, billOverride);

      await db.query('COMMIT');

      res.status(200).json({
        message: 'Sale bill generated successfully',
        transaction_id: result?.transaction_id ?? result,
        remaining_order: result?.remaining_order ?? null,
      });
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
