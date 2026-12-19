const crypto = require('node:crypto');
const Razorpay = require('razorpay');
const ServerError = require('@/utils/serverError');
const Database = require('@/service/database');
const OrderService = require('@/components/order/order.service');
const {
  buildCheckoutContext,
  calculateCheckoutTotals,
  cartItemsToOrderItems,
} = require('@/components/ecommerce/checkout/checkout.helper');
const { getOrCreateActiveCart } = require('@/components/ecommerce/cart/cart.helper');
const { recordEcommerceOrderPaymentCredit } = require('@/components/ecommerce/payment/ecommercePartyPayment.service');
const { recordInfluenceForOrder } = require('@/components/ecommerce/influencer/influencer.helper');
const Socket = require('@/service/socket');

const pendingSaleBills = new Set();


function emitEcommerceOrderCreated(result) {
  if (!result?.orderId || result.alreadyProcessed) return;

  const io = Socket.getSocketIo?.() || Socket.io;
  if (!io) {
    console.log('[socket] ecommerce-order-created skipped (io not ready)', result.orderId);
    return;
  }

  const payload = {
    orderId: result.orderId,
    orderNumber: result.orderNumber || null,
    storeId: result.storeId || null,
    partyId: result.partyId || null,
    amount: result.amount != null ? Number(result.amount) : null,
    source: result.source || 'ecommerce',
    createdAt: new Date().toISOString(),
  };

  if (payload.storeId) {
    io.to(`store:${payload.storeId}`).emit('ecommerce-order-created', payload);
    console.log('[socket] emit ecommerce-order-created → store:', payload.storeId, payload.orderNumber || payload.orderId);
  } else {
    io.emit('ecommerce-order-created', payload);
    console.log('[socket] emit ecommerce-order-created (global)', payload.orderNumber || payload.orderId);
  }
}

async function generateEcommerceSaleBillOnce(orderId) {
  const db = await Database.getConnection();
  try {
    await db.query('BEGIN');
    const order = await db.queryOne(
      'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    if (!order?.id || order.sale_bill || order.from !== 'ecommerce') {
      await db.query('ROLLBACK');
      return { skipped: true, reason: !order?.id ? 'missing' : order.sale_bill ? 'exists' : 'not_ecommerce' };
    }
    await OrderService.generateSaleBill(db, order, null);
    await db.query('COMMIT');
    return { ok: true };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

/**
 * Create ecommerce sale bill with retries.
 * Large carts used to fail once (30s statement timeout / heavy box checks) and never retry.
 */
async function ensureEcommerceSaleBill(orderId, { attempts = 3, delayMs = 1000 } = {}) {
  if (!orderId) return { skipped: true, reason: 'no_order' };
  if (pendingSaleBills.has(orderId)) return { skipped: true, reason: 'in_flight' };
  pendingSaleBills.add(orderId);

  let lastError = null;
  try {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        if (attempt > 1) {
          await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
        }
        const result = await generateEcommerceSaleBillOnce(orderId);
        if (result?.ok || result?.skipped) return result;
      } catch (error) {
        lastError = error;
        console.error(
          `[ecommerce] sale bill attempt ${attempt}/${attempts}:`,
          orderId,
          error?.message || error,
        );
      }
    }
    return { ok: false, error: lastError };
  } finally {
    pendingSaleBills.delete(orderId);
  }
}

function deferEcommerceSaleBill(orderId) {
  if (!orderId || pendingSaleBills.has(orderId)) return;
  // Keep response fast, but retry so large-cart bills still land after slow inventory work.
  setTimeout(() => {
    ensureEcommerceSaleBill(orderId).catch((error) => {
      console.error('[ecommerce] sale bill deferred failed:', orderId, error?.message || error);
    });
  }, 500);
}

function parseNotes(notes) {
  if (!notes) return {};
  if (typeof notes === 'string') {
    try {
      return JSON.parse(notes);
    } catch {
      return {};
    }
  }
  return notes;
}

/** Always pass a JSON string (or null) into jsonb columns. */
function toJsonbParam(value) {
  if (value == null) return null;
  if (typeof value === 'string') {
    try {
      JSON.parse(value);
      return value;
    } catch {
      return JSON.stringify({ raw: value });
    }
  }
  return JSON.stringify(value);
}

/** Build a flat gateway_response patch (no nested `payment` wrapper). */
function buildGatewayPatch({
  source,
  razorpay_order_id,
  razorpay_payment_id,
  razorpay_signature,
  gateway_response,
}) {
  const extra = gateway_response && typeof gateway_response === 'object' && !Array.isArray(gateway_response)
    ? gateway_response
    : {};

  return {
    ...extra,
    source,
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature: razorpay_signature || null,
  };
}

/** Merge previous gateway_response with a new Razorpay payload. */
function mergeGatewayResponse(existing, patch) {
  const base = parseNotes(existing);
  const next = patch && typeof patch === 'object' && !Array.isArray(patch)
    ? patch
    : { payload: patch };
  return {
    ...base,
    ...next,
    updated_at: new Date().toISOString(),
  };
}

function getRazorpayClient() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;

  if (!key_id || !key_secret) {
    throw new ServerError('ERROR', 'Payment gateway is not configured');
  }

  return new Razorpay({ key_id, key_secret });
}

function verifyHmacSha256(secret, data, signature) {
  if (!secret || !signature || data == null) return false;

  const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, 'utf8'),
      Buffer.from(String(signature), 'utf8'),
    );
  } catch {
    return false;
  }
}

/** Client checkout verify: HMAC(order_id|payment_id) with key secret. */
function verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature) {
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key_secret) {
    throw new ServerError('ERROR', 'Payment gateway is not configured');
  }

  return verifyHmacSha256(
    key_secret,
    `${razorpay_order_id}|${razorpay_payment_id}`,
    razorpay_signature,
  );
}

/** Webhook auth: HMAC(raw body) with webhook secret. */
function verifyRazorpayWebhookSignature(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    throw new ServerError('ERROR', 'Payment webhook is not configured');
  }

  return verifyHmacSha256(secret, rawBody, signature);
}

async function fetchCapturedRazorpayPayment(razorpayOrderId) {
  if (!razorpayOrderId) {
    return null;
  }

  const client = getRazorpayClient();

  try {
    const response = await client.orders.fetchPayments(razorpayOrderId);
    const items = Array.isArray(response?.items)
      ? response.items
      : Array.isArray(response)
        ? response
        : [];
    return items.find((payment) => payment?.status === 'captured') || null;
  } catch (error) {
    const statusCode = error?.statusCode || error?.status || error?.response?.status;
    const errorCode = error?.error?.code || error?.response?.data?.error?.code;

    if (statusCode === 404 || errorCode === 'BAD_REQUEST_ERROR') {
      return null;
    }
 if (
      error instanceof TypeError
      || statusCode == null
      || /reading ['"]status['"]/i.test(String(error?.message || ''))
    ) {
      return null;
    }

    const description = error?.error?.description || error?.message || 'Failed to fetch payment status';
    throw new ServerError('ERROR', description);
  }
}

async function createRazorpayOrder(amountInPaise, receipt, notes) {
  const client = getRazorpayClient();

  try {
    return await client.orders.create({
      amount: amountInPaise,
      currency: 'INR',
      receipt: String(receipt).slice(0, 40),
      notes: Object.fromEntries(
        Object.entries(notes).map(([key, value]) => [key, String(value)]),
      ),
    });
  } catch (error) {
    const description = error?.error?.description || error?.message || 'Failed to create payment order';
    throw new ServerError('ERROR', description);
  }
}

async function getPaymentTransactionByRazorpayOrderId(db, razorpayOrderId, forUpdate = false) {
  const lock = forUpdate ? 'FOR UPDATE' : '';
  return db.queryOne(
    `
      SELECT *
      FROM payment_transactions
      WHERE razorpay_order_id = $1
      ${lock}
    `,
    [razorpayOrderId],
  );
}

async function getPendingPartyPayment(db, partyId, cartId) {
  return db.queryOne(
    `
      SELECT *
      FROM payment_transactions
      WHERE party_id = $1
        AND cart_id = $2
        AND order_created = false
        AND razorpay_order_id IS NOT NULL
        AND status IN ('pending', 'failed')
      ORDER BY created_at DESC
      LIMIT 1
    `,
    [partyId, cartId],
  );
}

function selectCartItemsForPaidAmount(items, paidAmount, couponDiscount = 0) {
  const paid = Number(paidAmount);
  const couponOpts = { couponDiscount: Number(couponDiscount) || 0 };
  const total = items.reduce((sum, item) => sum + Number(item.line_total || 0), 0);
  const fullTotals = calculateCheckoutTotals(total, couponOpts);

  if (Math.abs(fullTotals.grand_total - paid) < 0.02) {
    return { items, totals: fullTotals };
  }

  const selected = [];
  let subtotal = 0;

  for (const item of items) {
    const lineTotal = Number(item.line_total || 0);
    const nextTotals = calculateCheckoutTotals(subtotal + lineTotal, couponOpts);
    if (nextTotals.grand_total > paid + 0.02) {
      break;
    }
    selected.push(item);
    subtotal += lineTotal;
  }

  if (
    !selected.length
    || Math.abs(calculateCheckoutTotals(subtotal, couponOpts).grand_total - paid) >= 0.02
  ) {
    return { items, totals: fullTotals };
  }

  return { items: selected, totals: calculateCheckoutTotals(subtotal, couponOpts) };
}

async function removeOrderedItemsFromCart(db, storeId, cartId, orderedItems) {
  if (!orderedItems?.length) {
    return;
  }

  const { clearCartReservation } = require('@/components/ecommerce/reservation/reservation.helper');
  await clearCartReservation(db, { storeId, cartId });

  const productIds = [...new Set(orderedItems.map((item) => item.product_id))];

  await db.query(
    'DELETE FROM cart_items WHERE cart_id = $1 AND product_id = ANY($2::uuid[])',
    [cartId, productIds],
  );

  const remaining = await db.queryOne(
    'SELECT COUNT(*)::int AS count FROM cart_items WHERE cart_id = $1',
    [cartId],
  );

  if (!remaining?.count) {
    await db.query(
      `
        UPDATE carts
        SET status = 'completed', updated_at = NOW()
        WHERE id = $1
      `,
      [cartId],
    );
  } else {
    await db.query(
      'UPDATE carts SET updated_at = NOW() WHERE id = $1',
      [cartId],
    );
  }
}

async function processSuccessfulPayment(db, {
  razorpay_order_id,
  razorpay_payment_id,
  razorpay_signature,
  gateway_response = null,
  skipSignatureVerify = false,
}) {
  const payment = await getPaymentTransactionByRazorpayOrderId(db, razorpay_order_id, true);

  if (!payment) {
    throw new ServerError('NOT_FOUND', 'Payment record not found');
  }

  // Already created an orders-table row for this payment — return it (idempotent)
  if (payment.order_created && payment.order_id) {
    const existingOrder = await db.queryOne(
      'SELECT id, order_number, store_id FROM orders WHERE id = $1',
      [payment.order_id],
    );

    if (existingOrder) {
      if (gateway_response || razorpay_payment_id) {
        const merged = mergeGatewayResponse(payment.gateway_response, buildGatewayPatch({
          source: skipSignatureVerify ? 'webhook_idempotent' : 'verify_idempotent',
          razorpay_order_id,
          razorpay_payment_id: razorpay_payment_id || payment.razorpay_payment_id,
          razorpay_signature,
          gateway_response,
        }));
        await db.query(
          `
            UPDATE payment_transactions
            SET
              razorpay_payment_id = COALESCE($2, razorpay_payment_id),
              razorpay_signature = COALESCE($3, razorpay_signature),
              gateway_response = $4::jsonb,
              updated_at = NOW()
            WHERE id = $1
          `,
          [
            payment.id,
            razorpay_payment_id || null,
            razorpay_signature || null,
            toJsonbParam(merged),
          ],
        );
      }

      await recordEcommerceOrderPaymentCredit(db, {
        storeId: existingOrder.store_id,
        partyId: payment.party_id,
        orderId: existingOrder.id,
        orderNumber: existingOrder.order_number,
        amount: payment.amount,
      });

      return {
        success: true,
        orderId: existingOrder.id,
        orderNumber: existingOrder.order_number,
        storeId: existingOrder.store_id,
        partyId: payment.party_id,
        amount: Number(payment.amount) || null,
        alreadyProcessed: true,
        source: 'ecommerce',
      };
    }
  }

  if (
    !skipSignatureVerify
    && !verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)
  ) {
    const failedGateway = mergeGatewayResponse(payment.gateway_response, {
      source: 'verify_signature_failed',
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      ...(gateway_response && typeof gateway_response === 'object' ? gateway_response : {}),
    });

    await db.query(
      `
        UPDATE payment_transactions
        SET
          status = 'failed',
          payment_verified = false,
          failure_reason = $2,
          razorpay_payment_id = COALESCE($4, razorpay_payment_id),
          razorpay_signature = COALESCE($5, razorpay_signature),
          gateway_response = $3::jsonb,
          updated_at = NOW()
        WHERE id = $1
      `,
      [
        payment.id,
        'Invalid payment signature',
        toJsonbParam(failedGateway),
        razorpay_payment_id || null,
        razorpay_signature || null,
      ],
    );
    throw new ServerError('ERROR', 'Invalid payment signature');
  }

  const notes = parseNotes(payment.notes);
  const cartRow = await db.queryOne(
    'SELECT store_id, customer_address_id FROM carts WHERE id = $1',
    [payment.cart_id],
  );
  if (!cartRow?.store_id) {
    throw new ServerError('ERROR', 'Cart not found for payment');
  }

  const addressId = notes.addressId || notes.address_id || cartRow.customer_address_id;
  if (!addressId) {
    throw new ServerError('ERROR', 'Delivery address missing on payment record');
  }

  const { cart, shipping_address } = await buildCheckoutContext(
    db,
    payment.party_id,
    cartRow.store_id,
    addressId,
  );

  const paidAmount = Number(payment.amount);
  const { items: orderCartItems, totals } = selectCartItemsForPaidAmount(
    cart.items,
    paidAmount,
    cart.coupon_discount || 0,
  );

  const orderItems = await cartItemsToOrderItems(db, cart.store_id, orderCartItems);
  const order_number = await OrderService.getNextRootOrderNumber(db, cart.store_id);

  const additionalCharges = totals.shipping > 0
    ? [{ name: 'Shipping', amount: totals.shipping }]
    : [];

  // Create proper ecommerce order in `orders` (not sale_order / transactions)
  const order = await db.namedQueryOne(
    `
      INSERT INTO orders (
        order_number,
        store_id,
        party_id,
        payment_method,
        date,
        subtotal,
        discount,
        cash_discount,
        tax,
        total_amount,
        additional_charges,
        remark,
        status,
        type,
        "from",
        shipping_address,
        customer_address_id,
        is_gst,
        gst_number,
        company_name,
        sale_bill
      )
      VALUES (
        $order_number,
        $store_id,
        $party_id,
        'online',
        NOW(),
        $subtotal,
        $discount,
        $cash_discount,
        $tax,
        $total_amount,
        $additional_charges,
        $remark,
        'processing',
        'sale',
        'ecommerce',
        $shipping_address,
        $customer_address_id,
        $is_gst,
        $gst_number,
        $company_name,
        false
      )
      RETURNING id, order_number
    `,
    {
      order_number,
      store_id: cart.store_id,
      party_id: payment.party_id,
      subtotal: Number(orderItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0).toFixed(2)),
      discount: totals.discount_percent || 0,
      cash_discount: Number(totals.coupon_discount) || 0,
      tax: Number(totals.tax) || 0,
      total_amount: totals.grand_total,
      additional_charges: additionalCharges,
      remark: 'Ecommerce order',
      shipping_address,
      customer_address_id: addressId,
      is_gst: Boolean(notes.is_gst),
      gst_number: notes.gst_number || null,
      company_name: notes.company_name || null,
    },
  );

  await OrderService.insertOrderItems(db, order.id, orderItems);
  await OrderService.prepareEcommerceOrderForSaleBill(db, order.id);

  try {
    await recordInfluenceForOrder(db, {
      partyId: payment.party_id,
      orderId: order.id,
      orderAmount: totals.grand_total,
    });
  } catch (influenceError) {
    console.warn(
      'Could not record influencer commission:',
      influenceError?.message || influenceError,
    );
  }

  if (cart.coupon_id && Number(totals.coupon_discount) > 0) {
    try {
      await db.query(
        `
          INSERT INTO coupon_redemptions (
            coupon_id, store_id, party_id, cart_id, order_id,
            discount_amount, code_snapshot, meta
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
        `,
        [
          cart.coupon_id,
          cart.store_id,
          payment.party_id,
          cart.id,
          order.id,
          totals.coupon_discount,
          cart.coupon_code || null,
          JSON.stringify({ source: 'ecommerce', payment_id: payment.id }),
        ],
      );
      await db.query(
        `
          UPDATE coupons
          SET used_count = used_count + 1, updated_at = NOW()
          WHERE id = $1
        `,
        [cart.coupon_id],
      );
    } catch (redeemError) {
      console.warn('Could not record coupon redemption:', redeemError?.message || redeemError);
    }
  }

  await recordEcommerceOrderPaymentCredit(db, {
    storeId: cart.store_id,
    partyId: payment.party_id,
    orderId: order.id,
    orderNumber: order.order_number,
    amount: totals.grand_total,
  });

  await removeOrderedItemsFromCart(db, cart.store_id, cart.id, orderCartItems);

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

  const successGateway = mergeGatewayResponse(
    payment.gateway_response,
    buildGatewayPatch({
      source: skipSignatureVerify ? 'webhook' : 'verify',
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      gateway_response,
    }),
  );

  await db.query(
    `
      UPDATE payment_transactions
      SET
        order_id = $2,
        razorpay_payment_id = $3,
        razorpay_signature = $4,
        amount = $5,
        status = 'success',
        payment_verified = true,
        order_created = true,
        payment_method = 'online',
        gateway_response = $6::jsonb,
        failure_reason = NULL,
        updated_at = NOW()
      WHERE id = $1
    `,
    [
      payment.id,
      order.id,
      razorpay_payment_id,
      razorpay_signature || null,
      totals.grand_total,
      toJsonbParam(successGateway),
    ],
  );

  return {
    success: true,
    orderId: order.id,
    orderNumber: order.order_number,
    storeId: cart.store_id,
    partyId: payment.party_id,
    amount: totals.grand_total,
    alreadyProcessed: false,
    source: 'ecommerce',
  };
}

async function markPaymentRecoveryFailed(db, paymentId, reason) {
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

async function markPaymentFailedByRazorpayOrderId(
  db,
  razorpayOrderId,
  reason,
  gatewayResponse = null,
) {
  if (!razorpayOrderId) return null;

  const existing = await getPaymentTransactionByRazorpayOrderId(db, razorpayOrderId, false);
  if (!existing || existing.order_created || existing.status === 'success') {
    return existing
      ? { id: existing.id, status: existing.status }
      : null;
  }

  const failedGateway = mergeGatewayResponse(existing.gateway_response, {
    source: 'payment_failed',
    razorpay_order_id: razorpayOrderId,
    ...(gatewayResponse && typeof gatewayResponse === 'object' ? gatewayResponse : {}),
  });

  return db.queryOne(
    `
      UPDATE payment_transactions
      SET
        status = 'failed',
        payment_verified = false,
        failure_reason = $2,
        gateway_response = $3::jsonb,
        updated_at = NOW()
      WHERE razorpay_order_id = $1
        AND status IN ('pending', 'failed')
        AND order_created = false
      RETURNING id, status
    `,
    [
      razorpayOrderId,
      String(reason || 'Payment failed').slice(0, 500),
      toJsonbParam(failedGateway),
    ],
  );
}

async function recoverPendingCapturedPayment(db, partyId, storeId) {
  const cart = await getOrCreateActiveCart(db, partyId, storeId);
  const pendingPayment = await getPendingPartyPayment(db, partyId, cart.id);

  if (!pendingPayment?.razorpay_order_id) {
    return null;
  }

  const captured = await fetchCapturedRazorpayPayment(pendingPayment.razorpay_order_id);
  if (!captured) {
    return null;
  }

  // Captured on Razorpay but cart has no lines (cleared / already ordered elsewhere).
  // Never block add-to-cart — mark stale pending payment failed and continue.
  const itemCount = await db.queryOne(
    'SELECT COUNT(*)::int AS count FROM cart_items WHERE cart_id = $1',
    [cart.id],
  );
  if (!itemCount?.count) {
    await markPaymentRecoveryFailed(
      db,
      pendingPayment.id,
      `Cart empty on recovery (razorpay_order_id=${pendingPayment.razorpay_order_id}, payment_id=${captured.id})`,
    );
    return null;
  }

  await db.query('BEGIN');

  try {
    const result = await processSuccessfulPayment(db, {
      razorpay_order_id: pendingPayment.razorpay_order_id,
      razorpay_payment_id: captured.id,
      razorpay_signature: null,
      gateway_response: {
        source: 'recover_captured',
        payment: captured,
      },
      skipSignatureVerify: true,
    });

    await db.query('COMMIT');
    deferEcommerceSaleBill(result?.orderId);
    emitEcommerceOrderCreated(result);
    return result;
  } catch (error) {
    await db.query('ROLLBACK');

    const message = error?.message || String(error);
    // Recovery must not break cart upsert / merge / checkout create
    if (
      message.includes('Cart is empty')
      || message.includes('Delivery address missing')
      || message.includes('Cart not found')
    ) {
      await markPaymentRecoveryFailed(
        db,
        pendingPayment.id,
        `Recovery aborted: ${message} (razorpay_order_id=${pendingPayment.razorpay_order_id})`,
      );
      return null;
    }

    throw error;
  }
}

module.exports = {
  createRazorpayOrder,
  fetchCapturedRazorpayPayment,
  getPaymentTransactionByRazorpayOrderId,
  getPendingPartyPayment,
  getRazorpayClient,
  markPaymentFailedByRazorpayOrderId,
  mergeGatewayResponse,
  deferEcommerceSaleBill,
  ensureEcommerceSaleBill,
  emitEcommerceOrderCreated,
  processSuccessfulPayment,
  recoverPendingCapturedPayment,
  toJsonbParam,
  verifyHmacSha256,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
};
