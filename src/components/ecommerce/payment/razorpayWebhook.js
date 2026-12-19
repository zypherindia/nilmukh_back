const Joi = require('joi');
const ServerError = require('@/utils/serverError');
const {
  markPaymentFailedByRazorpayOrderId,
  deferEcommerceSaleBill,
  emitEcommerceOrderCreated,
  processSuccessfulPayment,
  verifyRazorpayWebhookSignature,
} = require('@/components/ecommerce/payment/payment.helper');

const NON_RETRYABLE = [
  'Cart is empty',
  'Delivery address missing',
  'Cart not found',
  'Payment record not found',
];

function isNonRetryable(error) {
  const message = error?.message || String(error);
  return NON_RETRYABLE.some((part) => message.includes(part));
}

exports.validationSchema = {
  headers: Joi.object({
    'x-razorpay-signature': Joi.string().required(),
  }).unknown(true),
};

exports.controller = async (req, res, next, db) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const rawBody = req.body;

    if (!Buffer.isBuffer(rawBody)) {
      throw new ServerError('ERROR', 'Invalid webhook body');
    }

    if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
      throw new ServerError('ERROR', 'Invalid webhook signature');
    }

    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new ServerError('ERROR', 'Invalid webhook JSON');
    }

    const event = payload?.event;
    const payment = payload?.payload?.payment?.entity || null;

    await db.query('BEGIN');

    try {
      let result;

      if (event === 'payment.captured') {
        if (!payment?.id || !payment?.order_id) {
          result = { handled: false, reason: 'missing_payment_ids', event };
        } else if (payment.status && payment.status !== 'captured') {
          result = { handled: false, reason: 'not_captured', event };
        } else {
          // Same success path as verifyPayment.js
          const processed = await processSuccessfulPayment(db, {
            razorpay_order_id: payment.order_id,
            razorpay_payment_id: payment.id,
            razorpay_signature: null,
            gateway_response: {
              event,
              payment,
            },
            skipSignatureVerify: true,
          });
          result = { handled: true, event, ...processed };
        }
      } else if (event === 'payment.failed') {
        const updated = await markPaymentFailedByRazorpayOrderId(
          db,
          payment?.order_id,
          payment?.error_description || payment?.error_code || 'Payment failed',
          { event, payment },
        );
        result = {
          handled: true,
          event,
          paymentTransactionId: updated?.id || null,
          status: updated?.status || 'ignored',
        };
      } else {
        result = { handled: false, reason: 'ignored_event', event: event || null };
      }

      await db.query('COMMIT');

      deferEcommerceSaleBill(result?.orderId);
      emitEcommerceOrderCreated(result);

      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      await db.query('ROLLBACK');

      // Valid signature but unrecoverable business state — ack so Razorpay stops retrying
      if (isNonRetryable(error)) {
        return res.status(200).json({
          success: false,
          handled: false,
          reason: error.message || String(error),
        });
      }

      throw error;
    }
  } catch (error) {
    next(error);
  }
};
