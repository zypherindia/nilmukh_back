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
  const { store_id } = req.params;
  const body = req.body;

  req.user.permissionCheck(store_id, 'coupon.create');

  const code = normalizeCode(body.code);
  const targets = await assertTargetsExist(db, store_id, body.scope, body.target_ids);
  const discountPayload = buildDiscountPayload(body);
  const isInfluencer = body.scope === 'influencer';

  try {
    await db.query('BEGIN');

    const coupon = await db.queryOne(
      `
        INSERT INTO coupons (
          store_id, code, title, description, scope, priority,
          discount_type, discount_value, discount, max_discount_amount,
          min_order_amount, min_eligible_amount,
          starts_at, ends_at, usage_limit_total, usage_limit_per_party,
          is_auto_apply, is_stackable, is_active, is_influencer,
          created_by, updated_by
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9::jsonb, $10,
          $11, $12,
          $13, $14, $15, $16,
          $17, $18, $19, $20,
          $21, $21
        )
        RETURNING *
      `,
      [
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

    await replaceCouponTargets(db, coupon.id, targets);
    await db.query('COMMIT');

    const full = await getStoreCoupon(db, store_id, coupon.id);
    res.status(201).json(full);
  } catch (error) {
    try { await db.query('ROLLBACK'); } catch { /* ignore */ }
    if (error?.code === '23505') {
      throw new ServerError('BAD_REQUEST', 'Coupon code already exists for this store');
    }
    throw error;
  }
};
