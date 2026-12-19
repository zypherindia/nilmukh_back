const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { getStoreCoupon } = require('./coupon.helper');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    coupon_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    is_active: Joi.boolean().required(),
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
  const { is_active } = req.body;

  req.user.permissionCheck(store_id, 'coupon.update');
  await getStoreCoupon(db, store_id, coupon_id);

  const updated = await db.queryOne(
    `
      UPDATE coupons
      SET
        is_active = $3,
        updated_by = $4,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND store_id = $2 AND is_deleted = false
      RETURNING *
    `,
    [coupon_id, store_id, is_active, req.user.id],
  );

  if (!updated) throw new ServerError('NOT_FOUND', 'Coupon not found');

  res.status(200).json(updated);
};
