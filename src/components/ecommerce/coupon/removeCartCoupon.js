const {
  getOrCreateActiveCart,
  getCartSummary,
} = require('@/components/ecommerce/cart/cart.helper');

exports.controller = async (req, res, next, db) => {
  const { party_id, store_id } = req.customer;

  const cart = await getOrCreateActiveCart(db, party_id, store_id);

  await db.query(
    `
      UPDATE carts
      SET
        coupon_id = NULL,
        coupon_code = NULL,
        coupon_discount = 0,
        updated_at = NOW()
      WHERE id = $1
    `,
    [cart.id],
  );

  const nextCart = await getCartSummary(db, party_id, store_id);
  res.status(200).json({
    message: 'Coupon removed',
    cart: {
      ...nextCart,
      coupon_id: null,
      coupon_code: null,
      coupon_discount: 0,
    },
  });
};
