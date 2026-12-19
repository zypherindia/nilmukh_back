const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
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

  req.user.permissionCheck(store_id, 'coupon.delete');
  await getStoreCoupon(db, store_id, coupon_id);

  const deleted = await db.queryOne(
    `
      UPDATE coupons
      SET
        is_deleted = true,
        is_active = false,
        updated_by = $3,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND store_id = $2 AND is_deleted = false
      RETURNING id
    `,
    [coupon_id, store_id, req.user.id],
  );

  if (!deleted) throw new ServerError('NOT_FOUND', 'Coupon not found');

  // Clear from active carts
  await db.query(
    `
      UPDATE carts
      SET coupon_id = NULL, coupon_code = NULL, coupon_discount = 0, updated_at = NOW()
      WHERE coupon_id = $1 AND status = 'active'
    `,
    [coupon_id],
  );

  res.status(204).end();
};
