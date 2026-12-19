const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { getOrCreateActiveCart, setCartCustomerAddress } = require('@/components/ecommerce/cart/cart.helper');
const { buildCheckoutContext } = require('@/components/ecommerce/checkout/checkout.helper');
const {
  createRazorpayOrder,
  fetchCapturedRazorpayPayment,
  getPendingPartyPayment,
  deferEcommerceSaleBill,
  ensureEcommerceSaleBill,
  emitEcommerceOrderCreated,
  processSuccessfulPayment,
  recoverPendingCapturedPayment,
} = require('@/components/ecommerce/payment/payment.helper');
const {
  clearCartReservation,
  getActiveCartReservation,
  getCartReservation,
  renewCartReservationExpire,
  reserveCartForPayment,
  serializeReservation,
} = require('@/components/ecommerce/reservation/reservation.helper');

const { parseGstDetails } = require('@/components/ecommerce/checkout/gstin.helper');
const { attachInfluencerByCode } = require('@/components/ecommerce/influencer/influencer.helper');

exports.validationSchema = {
  body: Joi.object({
    addressId: Schema.uuid().required(),
    is_gst: Joi.boolean().optional().default(false),
    gst_number: Joi.string().trim().allow('', null).max(20).optional(),
    company_name: Joi.string().trim().allow('', null).max(200).optional(),
    influencer_code: Joi.string().trim().max(50).allow('', null).optional(),
  }),
};

async function markPendingAbandoned(db, paymentId, reason) {
  await db.query(
    `
      UPDATE payment_transactions
      SET
        status = 'failed',
        payment_verified = false,
        failure_reason = $2,
        updated_at = NOW()
      WHERE id = $1
        AND status = 'pending'
        AND order_created = false
    `,
    [paymentId, String(reason).slice(0, 500)],
  );
}

exports.controller = async (req, res, next, db) => {
  try {
    const { addressId, influencer_code } = req.body;
    const gst = parseGstDetails(req.body);
    const paymentNotes = JSON.stringify({
      addressId,
      is_gst: gst.is_gst,
      gst_number: gst.gst_number,
      company_name: gst.company_name,
    });
    const { party_id, store_id } = req.customer;

    // Checkout-time attach: only if customer is not already linked to an influencer.
    await attachInfluencerByCode(db, party_id, influencer_code, 'web');

    const activeCart = await getOrCreateActiveCart(db, party_id, store_id);
    const address = await setCartCustomerAddress(db, activeCart.id, party_id, addressId);

    const recovered = await recoverPendingCapturedPayment(db, party_id, store_id);
    if (recovered) {
      // recoverPendingCapturedPayment already COMMIT + emit + defer inside helper
      return res.status(200).json({
        recovered: true,
        success: true,
        orderId: recovered.orderId,
        orderNumber: recovered.orderNumber,
        transactionId: recovered.transactionId,
        transactionNumber: recovered.transactionNumber,
      });
    }

    const { cart, totals } = await buildCheckoutContext(db, party_id, store_id, addressId, {
      address,
    });
    const amountInPaise = Math.round(totals.grand_total * 100);

    const pending = await getPendingPartyPayment(db, party_id, cart.id);
    const reservation = await getCartReservation(db, cart.id);
    const activeReservation = await getActiveCartReservation(db, cart.id);

    // Scenario 2/3: existing Pay Now attempt for this cart
    if (pending?.razorpay_order_id) {
      const captured = await fetchCapturedRazorpayPayment(pending.razorpay_order_id);
      if (captured) {
        await db.query('BEGIN');
        try {
          const result = await processSuccessfulPayment(db, {
            razorpay_order_id: pending.razorpay_order_id,
            razorpay_payment_id: captured.id,
            razorpay_signature: null,
            gateway_response: {
              source: 'create_order_recover_captured',
              payment: captured,
            },
            skipSignatureVerify: true,
          });
          await db.query('COMMIT');
          emitEcommerceOrderCreated(result);
          try {
            const bill = await ensureEcommerceSaleBill(result?.orderId, { attempts: 3, delayMs: 750 });
            if (bill && bill.ok === false) deferEcommerceSaleBill(result?.orderId);
          } catch (billError) {
            console.error('[ecommerce] recover sale bill:', result?.orderId, billError?.message || billError);
            deferEcommerceSaleBill(result?.orderId);
          }
          return res.status(200).json({
            recovered: true,
            success: true,
            ...result,
          });
        } catch (error) {
          await db.query('ROLLBACK');
          throw error;
        }
      }

      const amountMatches = Math.abs(Number(pending.amount) - Number(totals.grand_total)) < 0.02;
      const sameOrderOnLogs = activeReservation?.razorpay_order_id === pending.razorpay_order_id;

      if (amountMatches && sameOrderOnLogs) {
        await db.query('BEGIN');
        try {
          const renewed = await renewCartReservationExpire(db, cart.id);
          await db.query(
            `
              UPDATE payment_transactions
              SET
                status = 'pending',
                payment_verified = false,
                failure_reason = NULL,
                notes = $2,
                updated_at = NOW()
              WHERE id = $1
            `,
            [pending.id, paymentNotes],
          );
          await db.query('COMMIT');
          return res.status(200).json({
            key: process.env.RAZORPAY_KEY_ID,
            amount: amountInPaise,
            currency: 'INR',
            razorpayOrderId: pending.razorpay_order_id,
            paymentTransactionId: pending.id,
            reused: true,
            reservation: serializeReservation(renewed || activeReservation),
          });
        } catch (error) {
          await db.query('ROLLBACK');
          throw error;
        }
      }

      // Cart/amount changed or hold expired — abandon old attempt and create fresh
      await db.query('BEGIN');
      try {
        await markPendingAbandoned(
          db,
          pending.id,
          'Superseded by new Pay Now (amount/cart/hold changed)',
        );
        await clearCartReservation(db, { storeId: store_id, cartId: cart.id });
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      }
    } else if (reservation) {
      await clearCartReservation(db, { storeId: store_id, cartId: cart.id });
    }

    const razorpayOrder = await createRazorpayOrder(
      amountInPaise,
      cart.id.replace(/-/g, ''),
      { party_id, cart_id: cart.id, addressId },
    );

    await db.query('BEGIN');
    try {
      const payment = await db.queryOne(
        `
          INSERT INTO payment_transactions (
            party_id,
            cart_id,
            razorpay_order_id,
            amount,
            currency,
            status,
            order_created,
            payment_verified,
            notes,
            gateway_response
          )
          VALUES ($1, $2, $3, $4, 'INR', 'pending', false, false, $5::jsonb, $6::jsonb)
          RETURNING id
        `,
        [
          party_id,
          cart.id,
          razorpayOrder.id,
          totals.grand_total,
          paymentNotes,
          JSON.stringify({
            source: 'create_order',
            razorpay_order: razorpayOrder,
            created_at: new Date().toISOString(),
          }),
        ],
      );

      const reserved = await reserveCartForPayment(db, {
        storeId: store_id,
        partyId: party_id,
        cartId: cart.id,
        razorpayOrderId: razorpayOrder.id,
      });

      await db.query('COMMIT');

      return res.status(200).json({
        key: process.env.RAZORPAY_KEY_ID,
        amount: amountInPaise,
        currency: 'INR',
        razorpayOrderId: razorpayOrder.id,
        paymentTransactionId: payment.id,
        reused: false,
        reservation: serializeReservation(reserved),
      });
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    next(error);
  }
};
