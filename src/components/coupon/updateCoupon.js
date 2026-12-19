const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  couponFieldsSchema,
  normalizeCode,
  assertTargetsExist,
  replaceCouponTargets,
  getStoreCoupon,
  buildDiscountPayload,
} = require('./coupon.helper');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
    coupon_id: Schema.uuid().required(),
  }),
  body: Joi.object(couponFieldsSchema)
    .or('discount', 'discount_type')
    .and('discount_type', 'discount_value'),
};

/**
 * @param {AppRequest} req
 * @param {import('express').Response} res
 * @param {Function} next
 * @param {DatabaseClient} db
 */
exports.controller = async (req, res, next, db) => {
  const { store_id, coupon_id } = req.params;
  const body = req.body;

  req.user.permissionCheck(store_id, 'coupon.update');
  await getStoreCoupon(db, store_id, coupon_id);

  const code = normalizeCode(body.code);
  const targets = await assertTargetsExist(db, store_id, body.scope, body.target_ids);
  const discountPayload = buildDiscountPayload(body);
  const isInfluencer = body.scope === 'influencer';

  try {
    await db.query('BEGIN');

    const updated = await db.queryOne(
      `
        UPDATE coupons
        SET
          code = $3,
          title = $4,
          description = $5,
          scope = $6,
          priority = $7,
          discount_type = $8,
          discount_value = $9,
          discount = $10::jsonb,
          max_discount_amount = $11,
          min_order_amount = $12,
          min_eligible_amount = $13,
          starts_at = $14,
          ends_at = $15,
          usage_limit_total = $16,
          usage_limit_per_party = $17,
          is_auto_apply = $18,
          is_stackable = $19,
          is_active = $20,
          is_influencer = $21,
          updated_by = $22,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND store_id = $2 AND is_deleted = false
        RETURNING id
      `,
      [
        coupon_id,
        store_id,
        code,
        String(body.title || '').trim(),
        body.description || '',
        body.scope,
        Number(body.priority) || 0,
        discountPayload.discount_type,
        discountPayload.discount_value,
        JSON.stringify(discountPayload.discount),
        body.max_discount_amount ?? null,
        discountPayload.min_order_amount,
        Number(body.min_eligible_amount) || 0,
        body.starts_at || null,
        body.ends_at || null,
        body.usage_limit_total ?? null,
        body.usage_limit_per_party ?? null,
        Boolean(body.is_auto_apply),
        Boolean(body.is_stackable),
        body.is_active !== false,
        isInfluencer,
        req.user.id,
      ],
    );

    if (!updated) throw new ServerError('NOT_FOUND', 'Coupon not found');

    await replaceCouponTargets(db, coupon_id, targets);
    await db.query('COMMIT');

    const full = await getStoreCoupon(db, store_id, coupon_id);
    res.status(200).json(full);
  } catch (error) {
    try { await db.query('ROLLBACK'); } catch { /* ignore */ }
    if (error?.code === '23505') {
      throw new ServerError('BAD_REQUEST', 'Coupon code already exists for this store');
    }
    throw error;
  }
};
