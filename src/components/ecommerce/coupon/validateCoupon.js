const Joi = require('joi');
const ServerError = require('@/utils/serverError');
const {
  getOrCreateActiveCart,
  listCartItems,
  mapCartItemRow,
  buildCartSummary,
} = require('@/components/ecommerce/cart/cart.helper');
const {
  findCouponByCode,
  evaluateCouponAgainstCart,
  assertPartyUsageAllowed,
} = require('@/components/coupon/coupon.helper');

exports.validationSchema = {
  body: Joi.object({
    code: Joi.string().trim().min(2).max(50).required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { party_id, store_id } = req.customer;
  const { code } = req.body;

  const cart = await getOrCreateActiveCart(db, party_id, store_id);
  const items = (await listCartItems(db, cart.id, store_id)).map(mapCartItemRow);
  const summary = buildCartSummary(cart, items);

  const coupon = await findCouponByCode(db, store_id, code);
  await assertPartyUsageAllowed(db, coupon, party_id);

  const result = await evaluateCouponAgainstCart(
    db,
    coupon,
    items,
    summary.subtotal,
    { partyId: party_id },
  );
  if (!result.ok) {
    throw new ServerError('INVALID_DATA', result.reason || 'Coupon not applicable');
  }

  res.status(200).json({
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
      is_influencer: Boolean(coupon.is_influencer) || coupon.scope === 'influencer',
    },
    discount_amount: result.discount_amount,
    eligible_subtotal: result.eligible_subtotal,
    cart_subtotal: summary.subtotal,
    payable_preview: Number(
      Math.max(0, summary.subtotal - result.discount_amount).toFixed(2),
    ),
  });
};
