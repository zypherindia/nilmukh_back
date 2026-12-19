const { getOrCreateActiveCart, MIN_CHECKOUT_AMOUNT } = require('./cart.helper');
const { clearCartReservation } = require('@/components/ecommerce/reservation/reservation.helper');

exports.controller = async (req, res, next, db) => {
  const partyId = req.customer.party_id;
  const storeId = req.customer.store_id;

  try {
    await db.query('BEGIN');

    const cart = await getOrCreateActiveCart(db, partyId, storeId);
    await clearCartReservation(db, { storeId, cartId: cart.id });

    await db.query('DELETE FROM cart_items WHERE cart_id = $1', [cart.id]);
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

    await db.query('COMMIT');

    return res.status(200).json({
      cart: {
        id: cart.id,
        store_id: cart.store_id,
        status: cart.status,
        items: [],
        item_count: 0,
        total_quantity: 0,
        subtotal: 0,
        shipping: 0,
        discount: 0,
        discount_percent: 0,
        coupon_id: null,
        coupon_code: null,
        coupon_discount: 0,
        grand_total: 0,
        free_shipping: false,
        min_order_amount: MIN_CHECKOUT_AMOUNT,
        checkout_allowed: false,
      },
    });
  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  }
};
