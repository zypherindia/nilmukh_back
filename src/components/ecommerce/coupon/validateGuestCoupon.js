const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { validateGuestCoupon } = require('./guestCoupon.helper');

exports.validationSchema = {
  body: Joi.object({
    store_id: Schema.uuid().required(),
    items: Joi.array()
      .items(
        Joi.object({
          product_id: Schema.uuid().required(),
          quantity: Joi.number().integer().min(1).required(),
          price: Joi.number().min(0).required(),
          box_quantity: Joi.number().integer().min(0).optional(),
        }),
      )
      .default([]),
    code: Joi.string().trim().min(2).max(50).optional(),
    coupon_id: Schema.uuid().optional(),
  }).or('code', 'coupon_id'),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, items, code, coupon_id } = req.body;
  const result = await validateGuestCoupon(db, store_id, items, { code, coupon_id });
  res.status(200).json(result);
};
