const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { listGuestAvailableCoupons } = require('./guestCoupon.helper');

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
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, items } = req.body;
  const result = await listGuestAvailableCoupons(db, store_id, items);
  res.status(200).json({
    ...result,
    applied_coupon_id: null,
  });
};
