const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const {
  processSuccessfulPayment,
  ensureEcommerceSaleBill,
  deferEcommerceSaleBill,
  emitEcommerceOrderCreated,
} = require('@/components/ecommerce/payment/payment.helper');

exports.validationSchema = {
  body: Joi.object({
    addressId: Schema.uuid().required(),
    razorpay_order_id: Joi.string().required(),
    razorpay_payment_id: Joi.string().required(),
    razorpay_signature: Joi.string().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    await db.query('BEGIN');

    const result = await processSuccessfulPayment(db, {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    });

    await db.query('COMMIT');

    emitEcommerceOrderCreated(result);

    // Await bill after commit so large carts still get a sale bill; never fail payment if bill lags.
    try {
      const bill = await ensureEcommerceSaleBill(result?.orderId, { attempts: 3, delayMs: 750 });
      if (bill && bill.ok === false) {
        deferEcommerceSaleBill(result?.orderId);
      }
    } catch (billError) {
      console.error('[ecommerce] verify sale bill:', result?.orderId, billError?.message || billError);
      deferEcommerceSaleBill(result?.orderId);
    }

    return res.status(200).json(result);
  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  }
};
