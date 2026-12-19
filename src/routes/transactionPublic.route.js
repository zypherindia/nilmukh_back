const express = require('express');
const { validate } = require('@/utils/validationHelper');
const getTransactionInvoiceExport = require('@/components/transaction/getTransactionInvoiceExport');

const router = express.Router();

router.get(
  '/invoice-details',
  validate(getTransactionInvoiceExport.validationSchema),
  getTransactionInvoiceExport.controller,
);

module.exports = router;
