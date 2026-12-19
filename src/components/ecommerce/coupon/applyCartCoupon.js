const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  getOrCreateActiveCart,
  listCartItems,
  mapCartItemRow,
  buildCartSummary,
  getCartSummary,
} = require('@/components/ecommerce/cart/cart.helper');
const {
  findCouponByCode,
  getStoreCoupon,
  evaluateCouponAgainstCart,
  assertPartyUsageAllowed,
} = require('@/components/coupon/coupon.helper');

exports.validationSchema = {
  body: Joi.object({
    code: Joi.string().trim().min(2).max(50).optional(),
    coupon_id: Schema.uuid().optional(),
  }).or('code', 'coupon_id'),
};

exports.controller = async (req, res, next, db) => {
  const { party_id, store_id } = req.customer;
  const { code, coupon_id } = req.body;

  const cart = await getOrCreateActiveCart(db, party_id, store_id);
  const items = (await listCartItems(db, cart.id, store_id)).map(mapCartItemRow);
  const summary = buildCartSummary(cart, items);

  const coupon = coupon_id
    ? await getStoreCoupon(db, store_id, coupon_id)
    : await findCouponByCode(db, store_id, code);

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

  await db.query(
    `
      UPDATE carts
      SET
        coupon_id = $2,
        coupon_code = $3,
        coupon_discount = $4,
        updated_at = NOW()
      WHERE id = $1
    `,
    [cart.id, coupon.id, coupon.code, result.discount_amount],
  );

  const nextCart = await getCartSummary(db, party_id, store_id);
  res.status(200).json({
    message: 'Coupon applied',
    discount_amount: result.discount_amount,
    coupon: {
      id: coupon.id,
      code: coupon.code,
      title: coupon.title,
    },
    cart: {
      ...nextCart,
      coupon_id: coupon.id,
      coupon_code: coupon.code,
      coupon_discount: result.discount_amount,
    },
  });
};
