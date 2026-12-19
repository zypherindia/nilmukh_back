const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { loadCustomerInvoiceData } = require('@/components/ecommerce/order/loadCustomerInvoiceData');
const { buildCustomerInvoicePdfBuffer } = require('@/components/ecommerce/order/customerInvoicePdf');

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
};

/** Celestia storefront invoice — rose/gold classic PDF. */
exports.controller = async (req, res, next, db) => {
  try {
    const data = await loadCustomerInvoiceData(db, {
      order_id: req.params.order_id,
      party_id: req.customer.party_id,
    });

    const pdf = await buildCustomerInvoicePdfBuffer(data);
    const safeName = String(data.invoiceNo || data.orderNumber || 'invoice')
      .replace(/[^\w.-]+/g, '_');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="invoice_${safeName}.pdf"`);
    return res.status(200).send(pdf);
  } catch (error) {
    next(error);
  }
};
