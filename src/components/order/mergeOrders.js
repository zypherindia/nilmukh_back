const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const OrderService = require('./order.service');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    order_ids: Joi.array().items(Schema.uuid()).unique().min(2).max(50).required(),
    date: Joi.date().iso().optional(),
    remark: Joi.string().max(1000).allow('').optional(),
    discount: Joi.number().min(0).max(100).optional(),
    cash_discount: Joi.number().min(0).optional(),
    tax: Joi.number().min(0).optional(),
    additional_charges: Joi.array().items(Joi.object({
      name: Joi.string().required(),
      amount: Joi.number().min(0).required(),
    })).max(5).optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const body = req.body;

  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'transaction.create');

    try {
      await db.query('BEGIN');

      const mergedOrder = await OrderService.mergeOrders(db, store_id, {
        ...body,
        created_by: req.user.id,
        updated_by: req.user.id,
      });

      await db.query('COMMIT');

      res.status(201).json(mergedOrder);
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
