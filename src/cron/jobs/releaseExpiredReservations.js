const Database = require('@/service/database');
const Logger = require('@/service/logger');
const { clearCartReservation } = require('@/components/ecommerce/reservation/reservation.helper');
const {
  fetchCapturedRazorpayPayment,
  processSuccessfulPayment,
} = require('@/components/ecommerce/payment/payment.helper');
async function clearExpiredCartReservation(db, row) {
  await db.query('BEGIN');
  try {
    await clearCartReservation(db, {
      storeId: row.store_id,
      cartId: row.cart_id,
    });
    await db.query('COMMIT');
    return true;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function isPaymentCaptured(payment) {
  if (!payment?.razorpay_order_id) return false;
  try {
    const captured = await fetchCapturedRazorpayPayment(payment.razorpay_order_id);
    return captured || false;
  } catch (error) {
    Logger.error(
      `Unable to verify capture for order ${payment.razorpay_order_id}: ${error.message}`,
    );
    return null;
  }
}

async function handleCaptureTrue(db, row, payment, capturedPayment) {
  await db.query('BEGIN');
  try {
    await processSuccessfulPayment(db, {
      razorpay_order_id: payment.razorpay_order_id,
      razorpay_payment_id: capturedPayment?.id || null,
      razorpay_signature: null,
      gateway_response: {
        source: 'cron_expire_recover_captured',
        payment: capturedPayment || null,
      },
      skipSignatureVerify: true,
    });
    await db.query('COMMIT');
    return true;
  } catch (error) {
    await db.query('ROLLBACK');
    Logger.error(
      `Skip release cart ${row.cart_id}: captured recovery failed (${error.message})`,
    );
    return false;
  }
}

async function handleCaptureFalse(db, row) {
  try {
    await clearExpiredCartReservation(db, row);
    return true;
  } catch (error) {
    Logger.error(`Failed releasing cart ${row.cart_id}: ${error.message}`);
    return false;
  }
}

/**
 * Before releasing an expired hold:
 * 1) payment already success / order_created → clear leftover logs
 * 2) Razorpay captured but verify pending → create order (do NOT free stock)
 * 3) unpaid / not captured → release reserved stock
 * 4) cannot confirm Razorpay status → skip (safer than freeing paid stock)
 */
async function releaseExpiredReservations() {
  const db = await Database.getConnection();

  try {
    const expiredCarts = await db.queryAll(
      `
        SELECT DISTINCT
          rsl.cart_id,
          rsl.store_id,
          rsl.razorpay_order_id,
          rsl.party_id
        FROM reserved_stock_logs rsl
        WHERE rsl.expire_at <= NOW()
      `,
    );

    if (!expiredCarts.length) return 0;

    let released = 0;
    let recovered = 0;
    let skipped = 0;

    for (const row of expiredCarts) {
      try {
        const payment = row.razorpay_order_id
          ? await db.queryOne(
            `
              SELECT id, status, order_created, party_id, cart_id, razorpay_order_id
              FROM payment_transactions
              WHERE razorpay_order_id = $1
              ORDER BY created_at DESC
              LIMIT 1
            `,
            [row.razorpay_order_id],
          )
          : null;

        // Already verified — clear leftover reservation only
        if (payment?.order_created || payment?.status === 'success') {
          const ok = await handleCaptureFalse(db, row);
          if (ok) released += 1;
          else skipped += 1;
          continue;
        }

        const captured = await isPaymentCaptured(payment);
        if (captured === null) {
          skipped += 1;
          continue;
        }

        if (captured) {
          const ok = await handleCaptureTrue(db, row, payment, captured);
          if (ok) recovered += 1;
          else skipped += 1;
          continue;
        }

        const ok = await handleCaptureFalse(db, row);
        if (ok) released += 1;
        else skipped += 1;
      } catch (error) {
        Logger.error(`Failed releasing cart ${row.cart_id}: ${error.message}`);
      }
    }

    if (released || recovered || skipped) {
      Logger.info(
        `Expired reservations: released=${released}, recovered=${recovered}, skipped=${skipped}`,
      );
    }
    return released + recovered;
  } catch (error) {
    Logger.error(`Failed to release expired reservations: ${error.message}`);
    return 0;
  } finally {
    db.release();
  }
}

module.exports = releaseExpiredReservations;
