const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  findCouponByCode,
  getStoreCoupon,
  loadCouponTargets,
  evaluateCouponAgainstCart,
  isCouponWithinDate,
  isRestrictedAudienceScope,
} = require('@/components/coupon/coupon.helper');

const guestCartItemSchema = Joi.object({
  product_id: Schema.uuid().required(),
  quantity: Joi.number().integer().min(1).required(),
  price: Joi.number().min(0).required(),
  box_quantity: Joi.number().integer().min(0).optional(),
});

exports.guestCartBodySchema = {
  store_id: Schema.uuid().required(),
  items: Joi.array().items(guestCartItemSchema).default([]),
};

function mapGuestItems(items = []) {
  return items.map((item) => {
    const quantity = Number(item.quantity) || 0;
    const price = Number(item.price) || 0;
    return {
      product_id: item.product_id,
      quantity,
      box_quantity: Number(item.box_quantity) || 0,
      price,
      line_total: Number((price * quantity).toFixed(2)),
    };
  });
}

function guestSubtotal(items) {
  return items.reduce((sum, item) => sum + (Number(item.line_total) || 0), 0);
}

async function listGuestAvailableCoupons(db, storeId, rawItems) {
  const items = mapGuestItems(rawItems);
  const subtotal = guestSubtotal(items);

  const coupons = await db.queryAll(
    `
      SELECT *
      FROM coupons
      WHERE store_id = $1
        AND is_deleted = false
        AND is_active = true
        AND (starts_at IS NULL OR starts_at <= NOW())
        AND (ends_at IS NULL OR ends_at >= NOW())
      ORDER BY priority DESC, created_at DESC
    `,
    [storeId],
  );

  const available = [];
  for (const coupon of coupons) {
    if (!isCouponWithinDate(coupon)) continue;
    // Party / influencer coupons require a logged-in linked party — skip for guests.
    if (isRestrictedAudienceScope(coupon)) continue;
    coupon.targets = await loadCouponTargets(db, coupon.id);
    coupon.target_ids = coupon.targets.map((t) => t.target_id);

    const result = await evaluateCouponAgainstCart(db, coupon, items, subtotal);
    if (!result.ok) continue;

    available.push({
      id: coupon.id,
      code: coupon.code,
      title: coupon.title,
      description: coupon.description,
      scope: coupon.scope,
      priority: coupon.priority,
      discount_type: result.discount_type || coupon.discount_type,
      discount_value: result.discount_value ?? coupon.discount_value,
      discount: coupon.discount || null,
      max_discount_amount: coupon.max_discount_amount,
      min_order_amount: coupon.min_order_amount,
      is_auto_apply: coupon.is_auto_apply,
      discount_amount: result.discount_amount,
      eligible_subtotal: result.eligible_subtotal,
    });
  }

  available.sort(
    (a, b) =>
      (b.priority || 0) - (a.priority || 0)
      || (b.discount_amount || 0) - (a.discount_amount || 0),
  );

  return {
    cart_subtotal: subtotal,
    available,
    best_auto: available.find((c) => c.is_auto_apply) || null,
  };
}

async function validateGuestCoupon(db, storeId, rawItems, { code, coupon_id } = {}) {
  const items = mapGuestItems(rawItems);
  const subtotal = guestSubtotal(items);

  const coupon = coupon_id
    ? await getStoreCoupon(db, storeId, coupon_id)
    : await findCouponByCode(db, storeId, code);

  if (isRestrictedAudienceScope(coupon)) {
    throw new ServerError('INVALID_DATA', 'This coupon is not available for guest checkout');
  }

  const result = await evaluateCouponAgainstCart(db, coupon, items, subtotal);
  if (!result.ok) {
    throw new ServerError('INVALID_DATA', result.reason || 'Coupon not applicable');
  }

  return {
    valid: true,
    coupon: {
      id: coupon.id,
      code: coupon.code,
      title: coupon.title,
      scope: coupon.scope,
      discount_type: result.discount_type || coupon.discount_type,
      discount_value: result.discount_value ?? coupon.discount_value,
      discount: coupon.discount || null,
      max_discount_amount: coupon.max_discount_amount,
    },
    discount_amount: result.discount_amount,
    eligible_subtotal: result.eligible_subtotal,
    cart_subtotal: subtotal,
    payable_preview: Number(Math.max(0, subtotal - result.discount_amount).toFixed(2)),
  };
}

module.exports = {
  mapGuestItems,
  guestSubtotal,
  listGuestAvailableCoupons,
  validateGuestCoupon,
};
