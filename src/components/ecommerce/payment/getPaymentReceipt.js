const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { loadPaymentReceiptData } = require('@/components/ecommerce/payment/loadPaymentReceiptData');
const { buildPaymentReceiptPdfBuffer } = require('@/components/ecommerce/payment/paymentReceiptPdf');

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
};

/** Celestia storefront payment receipt — rose/gold PDF (same style as invoice). */
exports.controller = async (req, res, next, db) => {
  try {
    const data = await loadPaymentReceiptData(db, {
      order_id: req.params.order_id,
      party_id: req.customer.party_id,
    });

    const pdf = await buildPaymentReceiptPdfBuffer(data);
    const safeName = String(data.receiptNo || data.orderNumber || 'receipt')
      .replace(/[^\w.-]+/g, '_');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="payment_receipt_${safeName}.pdf"`);
    return res.status(200).send(pdf);
  } catch (error) {
    next(error);
  }
};
