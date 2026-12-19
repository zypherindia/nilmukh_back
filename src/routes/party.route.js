const express = require("express");
const { validate } = require("@/utils/validationHelper");
const { privateRoute, isRootUser } = require("@/middleware/auth");
const withDatabase = require("@/utils/withDatabase");

const upload = require("@/middleware/multer/fileUpload");
const getParty = require("@/components/party/getParty");
const updateParty = require("@/components/party/updateParty");
const updatePartyCourier = require("@/components/party/updatePartyCourier");
const sendFile = require("@/components/party/sendFile");
const sendMessage = require("@/components/party/sendMessage");
const listPartyTransactions = require("@/components/party/account/listPartyTransactions");
const deleteParty = require("@/components/party/deleteParty");
const restoreParty = require("@/components/party/restoreParty");
const listPartyTransactionsForExcelOrPdf = require("@/components/party/account/listPartyTranscationForExelOrPdf");
const exportPartyTransactions = require("@/components/party/account/exportPartyTransactions");
const previewTransactionBunch = require("@/components/party/account/transactionBunch/previewTransactionBunch");
const createTransactionBunch = require("@/components/party/account/transactionBunch/createTransactionBunch");
const listTransactionBunches = require("@/components/party/account/transactionBunch/listTransactionBunches");
const updateTransactionBunchClear = require("@/components/party/account/transactionBunch/updateTransactionBunchClear");
const categoryWiseProfit = require("@/components/party/analysis/categoryWiseProfit");
const productOverview = require("@/components/party/analysis/productOverview");
const billOverview = require("@/components/party/analysis/billOverview");
const monthlySaleReport = require("@/components/party/analysis/monthlySaleReport");
const updateAppAllow = require("@/components/party/updateAppAllow");
const createAttechedProduct = require("@/components/product/atteched/createAttechedProduct");
const listAttechedProduct = require("@/components/product/atteched/listAttechedProduct");
const createTempLink = require("@/components/party/temp_link/createTempLink");
const getTempLink = require("@/components/party/temp_link/getTempLink");
const getTempLinkDetail = require("@/components/party/temp_link/getTempLinkDetail");
const importLeadsFromExcel = require("@/components/party/importLeadsFromExcel");
const router = express.Router();

router
  .route("/temp-link")
  .post(validate(createTempLink.validationSchema), privateRoute, withDatabase(createTempLink.controller))

router
  .route("/temp-link/:store_id")
  .get(validate(getTempLink.validationSchema), privateRoute, withDatabase(getTempLink.controller));

router
  .route("/temp-link/:store_id/:temp_link_id")
  .get(validate(getTempLinkDetail.validationSchema), privateRoute, withDatabase(getTempLinkDetail.controller));

router
  .route("/:party_id/restore")
  .patch(
    validate(restoreParty.validationSchema),
    privateRoute,
    isRootUser,
    withDatabase(restoreParty.controller)
  );

router
  .route("/:party_id/courier")
  .patch(
    validate(updatePartyCourier.validationSchema),
    privateRoute,
    updatePartyCourier.controller
  );

router
  .route("/:party_id")
  .get(validate(getParty.validationSchema), privateRoute, getParty.controller)
  .put(
    validate(updateParty.validationSchema),
    privateRoute,
    updateParty.controller
  )
  .delete(
    validate(deleteParty.validationSchema),
    privateRoute,
    isRootUser,
    withDatabase(deleteParty.controller)
  );


  router
  .route("/:party_id/attached-products")
  .get(validate(listAttechedProduct.validationSchema), privateRoute, withDatabase(listAttechedProduct.controller))
  .post(validate(createAttechedProduct.validationSchema), privateRoute, withDatabase(createAttechedProduct.controller));


router
  .route("/:party_id/send-file")
  .post(
    privateRoute,
    upload.single("file"),
    validate(sendFile.validationSchema),
    sendFile.controller
  );

router
  .route("/:party_id/send-message")
  .post(
    privateRoute,
    validate(sendMessage.validationSchema),
    sendMessage.controller
  );

router
  .route("/:party_id/transaction-bunches/preview")
  .get(
    validate(previewTransactionBunch.validationSchema),
    privateRoute,
    previewTransactionBunch.controller
  );

router
  .route("/:party_id/transaction-bunches")
  .get(
    validate(listTransactionBunches.validationSchema),
    privateRoute,
    listTransactionBunches.controller
  )
  .post(
    validate(createTransactionBunch.validationSchema),
    privateRoute,
    createTransactionBunch.controller
  );

router
  .route("/:party_id/transaction-bunches/:bunch_id/clear")
  .patch(
    validate(updateTransactionBunchClear.validationSchema),
    privateRoute,
    updateTransactionBunchClear.controller
  );

router
  .route("/:party_id/transactions")
  .get(
    validate(listPartyTransactions.validationSchema),
    privateRoute,
    listPartyTransactions.controller
  );

router
  .route("/:party_id/transactions-data-for-excel-or-pdf")
  .get(
    validate(listPartyTransactionsForExcelOrPdf.validationSchema),
    privateRoute,
    listPartyTransactionsForExcelOrPdf.controller
  );

router
  .route("/:party_id/transactions-export")
  .get(
    validate(exportPartyTransactions.validationSchema),
    privateRoute,
    exportPartyTransactions.controller
  );

router
  .route("/:party_id/category-wise-profit")
  .get(
    validate(categoryWiseProfit.validationSchema),
    privateRoute,
    categoryWiseProfit.controller
  );

router
  .route("/:party_id/product-overview")
  .get(
    validate(productOverview.validationSchema),
    privateRoute,
    productOverview.controller
  );

router
  .route("/:party_id/bill-overview")
  .get(
    validate(billOverview.validationSchema),
    privateRoute,
    billOverview.controller
  );

router
  .route("/:party_id/monthly-sale-report")
  .get(
    validate(monthlySaleReport.validationSchema),
    privateRoute,
    monthlySaleReport.controller
  );

router
  .route("/:party_id/app-allow")
  .patch(
    validate(updateAppAllow.validationSchema),
    privateRoute,
    updateAppAllow.controller
  );

router.route("/import-leads-excel")
  .post(
    privateRoute,
    upload.single("file"),
    validate(importLeadsFromExcel.validationSchema),
    withDatabase(importLeadsFromExcel.controller),
  );


module.exports = router;
