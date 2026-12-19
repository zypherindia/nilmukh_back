const express = require('express');
const { privateRoute } = require('@/middleware/auth');
const { validate } = require('@/utils/validationHelper');
const withDatabase = require('@/utils/withDatabase');

const listPurchaseRequests = require('@/components/purchaseRequest/listPurchaseRequests');
const listPurchaseRequestBySupplierId = require('@/components/purchaseRequest/listPurchaseRequestBySupplierId');
const getPurchaseRequestById = require('@/components/purchaseRequest/getPurchaseRequestById');

const updatePurchaseRequestBill = require('@/components/purchaseRequest/updatePurchaseRequestBill');
const approvePurchaseRequestBill = require('@/components/purchaseRequest/approvePurchaseRequestBill');
const updatePurchaseRequestPrices = require('@/components/purchaseRequest/updatePurchaseRequestPrices');
const listPurchaseRequestBarcodeItems = require('@/components/purchaseRequest/listPurchaseRequestBarcodeItems');
const generatePurchaseRequestBarcodes = require('@/components/purchaseRequest/generatePurchaseRequestBarcodes');
const listSupplierTransactionHistory = require('@/components/purchaseRequest/listSupplierTransactionHistory');

const router = express.Router();

router
  .route('/')
  .get(
    validate(listPurchaseRequests.validationSchema),
    privateRoute,
    withDatabase(listPurchaseRequests.controller),
  );

router
  .route('/supplier')
  .get(
    validate(listPurchaseRequestBySupplierId.validationSchema),
    privateRoute,
    withDatabase(listPurchaseRequestBySupplierId.controller),
  );

router.get(
  '/:purchase_request_id/history',
  validate(listSupplierTransactionHistory.validationSchema),
  privateRoute,
  listSupplierTransactionHistory.controller,
);

router
  .route('/:purchase_request_id')
  .get(
    validate(getPurchaseRequestById.validationSchema),
    privateRoute,
    withDatabase(getPurchaseRequestById.controller),
  )
  .put(
    validate(updatePurchaseRequestBill.validationSchema),
    privateRoute,
    withDatabase(updatePurchaseRequestBill.controller),
  );

router
  .route('/:purchase_request_id/status')
  .put(
    validate(approvePurchaseRequestBill.validationSchema),
    privateRoute,
    withDatabase(approvePurchaseRequestBill.controller),
  );

router
  .route('/:purchase_request_id/prices')
  .put(
    validate(updatePurchaseRequestPrices.validationSchema),
    privateRoute,
    withDatabase(updatePurchaseRequestPrices.controller),
  );

router
  .route('/:purchase_request_id/barcode-items')
  .get(
    validate(listPurchaseRequestBarcodeItems.validationSchema),
    privateRoute,
    withDatabase(listPurchaseRequestBarcodeItems.controller),
  );

router
  .route('/:purchase_request_id/generate-barcodes')
  .post(
    validate(generatePurchaseRequestBarcodes.validationSchema),
    privateRoute,
    withDatabase(generatePurchaseRequestBarcodes.controller),
  );

module.exports = router;
