const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute, isRootUser } = require('@/middleware/auth');

const getTransaction = require('@/components/transaction/getTransaction');
const listTransactionHistory = require('@/components/transaction/listTransactionHistory');
const updateTransaction = require('@/components/transaction/updateTransaction');
const deleteTransaction = require('@/components/transaction/deleteTransaction');
const acceptTransaction = require('@/components/transaction/acceptTransaction');
const acceptSaleOrder = require('@/components/transaction/acceptSaleOrder');
const rejectTransaction = require('@/components/transaction/rejectTransaction');
const generateSaleBill = require('@/components/transaction/generateSaleBill');
const updateTransactionStatus = require('@/components/transaction/updateTransactionStatus');
const getBillVerify = require('@/components/billVerify/getBillVerify');
const verifyBillItem = require('@/components/billVerify/verifyBillItem');
const resetVerifyBillItem = require('@/components/billVerify/resetVerifyBillItem');
const resetAllVerifyBill = require('@/components/billVerify/resetAllVerifyBill');
const completeBillVerify = require('@/components/billVerify/completeBillVerify');
const listTransactionBarcodeItems = require('@/components/transaction/listTransactionBarcodeItems');
const updateTransactionProductPrices = require('@/components/transaction/updateTransactionProductPrices');
const convertPurchaseTransaction = require('@/components/transaction/convertPurchaseTransaction');
const getPurchaseConvertData = require('@/components/transaction/getPurchaseConvertData');
const updateTransactionImg = require('@/components/transaction/updateTransactionImg');

const router = express.Router();

router.put(
  '/items/:transaction_item_id/bill-verify',
  validate(verifyBillItem.validationSchema),
  privateRoute,
  verifyBillItem.controller,
);

router.delete(
  '/items/:transaction_item_id/bill-verify',
  validate(resetVerifyBillItem.validationSchema),
  privateRoute,
  resetVerifyBillItem.controller,
);

router.route('/:transaction_id')
  .get(validate(getTransaction.validationSchema), privateRoute, getTransaction.controller)
  .put(validate(updateTransaction.validationSchema), privateRoute, updateTransaction.controller)
  .delete(validate(deleteTransaction.validationSchema), privateRoute, deleteTransaction.controller);

router.get(
  '/:transaction_id/history',
  validate(listTransactionHistory.validationSchema),
  privateRoute,
  isRootUser,
  listTransactionHistory.controller,
);

router.get(
  '/:transaction_id/barcode-items',
  validate(listTransactionBarcodeItems.validationSchema),
  privateRoute,
  listTransactionBarcodeItems.controller,
);

router.put(
  '/:transaction_id/product-prices',
  validate(updateTransactionProductPrices.validationSchema),
  privateRoute,
  updateTransactionProductPrices.controller,
);

router.get(
  '/:transaction_id/convert',
  validate(getPurchaseConvertData.validationSchema),
  privateRoute,
  getPurchaseConvertData.controller,
);

router.post(
  '/:transaction_id/convert',
  validate(convertPurchaseTransaction.validationSchema),
  privateRoute,
  convertPurchaseTransaction.controller,
);

router.put(
  '/:transaction_id/img',
  validate(updateTransactionImg.validationSchema),
  privateRoute,
  updateTransactionImg.controller,
);

router.post('/:transaction_id/generate-sale-bill', validate(generateSaleBill.validationSchema), privateRoute, generateSaleBill.controller);
router.post('/:transaction_id/accept-sale-order', validate(acceptSaleOrder.validationSchema), privateRoute, acceptSaleOrder.controller);
router.get('/:transaction_id/bill-verify', validate(getBillVerify.validationSchema), privateRoute, getBillVerify.controller);
router.delete('/:transaction_id/bill-verify', validate(resetAllVerifyBill.validationSchema), privateRoute, resetAllVerifyBill.controller);
router.post('/:transaction_id/bill-verify/complete', validate(completeBillVerify.validationSchema), privateRoute, completeBillVerify.controller);

module.exports = router;
