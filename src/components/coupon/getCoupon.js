const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { getStoreCoupon } = require('./coupon.helper');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    coupon_id: Schema.uuid().required(),
  }),
};

/**
 * @param {AppRequest} req
 * @param {import('express').Response} res
 * @param {Function} next
 * @param {DatabaseClient} db
 */
exports.controller = async (req, res, next, db) => {
  const { store_id, coupon_id } = req.params;
  req.user.permissionCheck(store_id, 'coupon.read');

  const coupon = await getStoreCoupon(db, store_id, coupon_id);
  res.status(200).json(coupon);
};
