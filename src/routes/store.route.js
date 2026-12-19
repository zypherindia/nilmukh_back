const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute, isRootUser } = require('@/middleware/auth');
const withDatabase = require('@/utils/withDatabase');

// store analytics
const storeAnalyticsRoutes = require('./store-analytics.route');

// store
const createStore = require('@/components/store/createStore');
const listStores = require('@/components/store/listStores');
const updateStore = require('@/components/store/updateStore');
const updateStoreWhatsapp = require('@/components/store/updateStoreWhatsapp');
const listStoreWhatsappDevices = require('@/components/store/whatsapp/listStoreWhatsappDevices');
const createStoreWhatsappDevice = require('@/components/store/whatsapp/createStoreWhatsappDevice');
const deleteStoreWhatsappDevice = require('@/components/store/whatsapp/deleteStoreWhatsappDevice');
const activateStoreWhatsappDevice = require('@/components/store/whatsapp/activateStoreWhatsappDevice');
const updateStoreWhatsappDevice = require('@/components/store/whatsapp/updateStoreWhatsappDevice');
const getStore = require('@/components/store/getStore');
const getStoreMeta = require('@/components/store/getStoreMeta');
const updateStoreMeta = require('@/components/store/updateStoreMeta');

// party
const createParty = require('@/components/party/createParty');
const listParties = require('@/components/party/listParties');
const listDeletedParties = require('@/components/party/listDeletedParties');
const restoreAllDeletedParties = require('@/components/party/restoreAllDeletedParties');

// transaction
const createTransaction = require('@/components/transaction/createTransaction');
const listTransactions = require('@/components/transaction/listTransactions');
const listOrders = require('@/components/order/listOrders');

// inventory
const listInventories = require('@/components/inventory/listInventories');
const updateInventory = require('@/components/inventory/updateInventory');
const updateInventoryMaxQuantity = require('@/components/inventory/updateInventoryMaxQuantity');
const updateInventoryMaxOrderQuantityPercent = require('@/components/inventory/updateInventoryMaxOrderQuantityPercent');
const inventoryReports = require('@/components/reports/inventoryReports');
const productIdWiseParty = require('@/components/reports/productIdWiseParty');
const monthlyProductSale = require('@/components/reports/monthlyProductSale');
const productWiseSale = require('@/components/reports/productWiseSale');
const partyBoxSale = require('@/components/reports/partyBoxSale');
const partyPayableReceivableReport = require('@/components/reports/partyPayableReceivableReport');
const partyStoreOutstandingReport = require('@/components/reports/partyStoreOutstandingReport');
const stockCountReport = require('@/components/reports/stockCountReport');
const billVerifyReport = require('@/components/reports/billVerifyReport');
const billWiseProfitReport = require('@/components/reports/billWiseProfitReport');
const productWebVisibilityReport = require('@/components/reports/productWebVisibilityReport');
const categoryWebVisibilityReport = require('@/components/reports/categoryWebVisibilityReport');
const listStoreTransactionHistory = require('@/components/transaction/listStoreTransactionHistory');
const listBillsForVerify = require('@/components/billVerify/listBillsForVerify');

// store account
const createAccount = require('@/components/accounts/createAccount');
const listAccounts = require('@/components/accounts/listAccounts');

// note
const createNote = require('@/components/note/createNote');
const listNotes = require('@/components/note/listNotes');

// reminder
const createReminder = require('@/components/reminder/createReminder');
const listReminders = require('@/components/reminder/listReminders');

// stock transfer
const createStockTransfer = require('@/components/stockTransfer/createStockTransfer');
const listStockTransfers = require('@/components/stockTransfer/listStockTransfers');

// expense
const listExpenses = require('@/components/store/listExpenses');

// all transactions
const listAllTransactions = require('@/components/store/listAllTransactions');

// party stores
const listPartyStores = require('@/components/store/listPartyStores');

// employee
const createEmployee = require('@/components/employee/createEmployee');
const listEmployees = require('@/components/employee/listEmployees');

// day book
const getDayBook = require('@/components/store/etc/getDayBook');

// party csv export
const exportPartyCsv = require('@/components/store/etc/exportPartyCsv');
const exportInventoryStockMovementReport = require('@/components/reports/exportInventoryStockMovementReport');
const exportMonthlyProductSalesReport = require('@/components/reports/exportMonthlyProductSalesReport');
const exportProductWiseSaleReport = require('@/components/reports/exportProductWiseSaleReport');

// is black toggle
const IsBlackToggle = require('@/components/store/BlackToggle');

// stock counts
const stockCountsRoutes = require('./stockCounts.route');

// angadiya
const angadiyaRoutes = require('./angadiya.route');

// coupons
const couponRoutes = require('./coupon.route');

const router = express.Router();

router.use('/:store_id/angadiyas', privateRoute, angadiyaRoutes);
router.use('/:store_id/coupons', privateRoute, couponRoutes);

// store
router.route('/')
  .get(privateRoute, listStores.controller)
  .post(validate(createStore.validationSchema), privateRoute, isRootUser, withDatabase(createStore.controller));

router.route('/is-black')
  .post(privateRoute, IsBlackToggle.controller)
  .delete(privateRoute, IsBlackToggle.controller);

router.route('/:store_id')
  .get(validate(getStore.validationSchema), privateRoute, withDatabase(getStore.controller))
  .put(validate(updateStore.validationSchema), privateRoute, isRootUser, withDatabase(updateStore.controller));

router.route('/:store_id/whatsapp')
  .patch(validate(updateStoreWhatsapp.validationSchema), privateRoute, withDatabase(updateStoreWhatsapp.controller));

router.route('/:store_id/whatsapp/devices')
  .get(validate(listStoreWhatsappDevices.validationSchema), privateRoute, withDatabase(listStoreWhatsappDevices.controller))
  .post(validate(createStoreWhatsappDevice.validationSchema), privateRoute, withDatabase(createStoreWhatsappDevice.controller));

router.route('/:store_id/whatsapp/devices/:whatsapp_id')
  .put(validate(updateStoreWhatsappDevice.validationSchema), privateRoute, withDatabase(updateStoreWhatsappDevice.controller))
  .delete(validate(deleteStoreWhatsappDevice.validationSchema), privateRoute, withDatabase(deleteStoreWhatsappDevice.controller));

router.route('/:store_id/whatsapp/devices/:whatsapp_id/activate')
  .post(validate(activateStoreWhatsappDevice.validationSchema), privateRoute, withDatabase(activateStoreWhatsappDevice.controller));

// store analytics
router.use('/:store_id/analytics', storeAnalyticsRoutes);
router.use('/:store_id/stock-counts', stockCountsRoutes);

// store meta
router.route('/:store_id/meta')
  .get(validate(getStoreMeta.validationSchema), privateRoute, withDatabase(getStoreMeta.controller))
  .put(validate(updateStoreMeta.validationSchema), privateRoute, withDatabase(updateStoreMeta.controller));

// party
router.route('/:store_id/parties/deleted/restore-all')
  .patch(
    validate(restoreAllDeletedParties.validationSchema),
    privateRoute,
    isRootUser,
    withDatabase(restoreAllDeletedParties.controller),
  );

router.route('/:store_id/parties/deleted')
  .get(validate(listDeletedParties.validationSchema), privateRoute, isRootUser, listDeletedParties.controller);

router.route('/:store_id/parties')
  .get(validate(listParties.validationSchema), privateRoute, listParties.controller)
  .post(validate(createParty.validationSchema), privateRoute, createParty.controller);

// inventory
router.route('/:store_id/inventories')
  .get(validate(listInventories.validationSchema), privateRoute, listInventories.controller)
  .put(validate(updateInventory.validationSchema), privateRoute, updateInventory.controller);

// inventory max quantity
router.route('/:store_id/inventories/max-quantity')
  .put(validate(updateInventoryMaxQuantity.validationSchema), privateRoute, updateInventoryMaxQuantity.controller);

// inventory max order quantity percent
router.route('/:store_id/inventories/max-order-quantity-percent')
  .put(validate(updateInventoryMaxOrderQuantityPercent.validationSchema), privateRoute, updateInventoryMaxOrderQuantityPercent.controller);

router.route('/:store_id/reports/inventory')
  .get(validate(inventoryReports.validationSchema), privateRoute, inventoryReports.controller);
router.route('/:store_id/reports/inventory/:product_id/parties')
  .get(validate(productIdWiseParty.validationSchema), privateRoute, productIdWiseParty.controller);
router.route('/:store_id/reports/monthly-product-sales')
  .get(validate(monthlyProductSale.validationSchema), privateRoute, monthlyProductSale.controller);
router.route('/:store_id/reports/product-wise-sale')
  .get(validate(productWiseSale.validationSchema), privateRoute, productWiseSale.controller);
router.route('/:store_id/reports/party-box-sale')
  .get(validate(partyBoxSale.validationSchema), privateRoute, partyBoxSale.controller);
router.route('/:store_id/reports/party-payable-receivable')
  .get(validate(partyPayableReceivableReport.validationSchema), privateRoute, partyPayableReceivableReport.controller);
router.route('/:store_id/reports/party-store-outstanding')
  .get(validate(partyStoreOutstandingReport.validationSchema), privateRoute, partyStoreOutstandingReport.controller);
router.route('/:store_id/reports/stock-count')
  .get(validate(stockCountReport.validationSchema), privateRoute, stockCountReport.controller);
router.route('/:store_id/reports/bill-verify')
  .get(validate(billVerifyReport.validationSchema), privateRoute, billVerifyReport.controller);
router.route('/:store_id/reports/bill-wise-profit')
  .get(validate(billWiseProfitReport.validationSchema), privateRoute, billWiseProfitReport.controller);
router.route('/:store_id/reports/product-web-visibility')
  .get(validate(productWebVisibilityReport.validationSchema), privateRoute, productWebVisibilityReport.controller);
router.route('/:store_id/reports/category-web-visibility')
  .get(validate(categoryWebVisibilityReport.validationSchema), privateRoute, categoryWebVisibilityReport.controller);

// transaction change logs report
router.route('/:store_id/reports/transaction-change-logs')
  .get(validate(listStoreTransactionHistory.validationSchema), privateRoute, listStoreTransactionHistory.controller);

router.route('/:store_id/bill-verify')
  .get(validate(listBillsForVerify.validationSchema), privateRoute, listBillsForVerify.controller);

// transaction
router.route('/:store_id/transactions')
  .get(validate(listTransactions.validationSchema), privateRoute, listTransactions.controller)
  .post(validate(createTransaction.validationSchema), privateRoute, createTransaction.controller);

// order
const createOrder = require('@/components/order/createOrder');
const mergeOrders = require('@/components/order/mergeOrders');
router.route('/:store_id/orders/merge')
  .post(validate(mergeOrders.validationSchema), privateRoute, mergeOrders.controller);

router.route('/:store_id/orders')
  .get(validate(listOrders.validationSchema), privateRoute, listOrders.controller)
  .post(validate(createOrder.validationSchema), privateRoute, createOrder.controller);

// store account
router.route('/:store_id/accounts')
  .get(validate(listAccounts.validationSchema), privateRoute, listAccounts.controller)
  .post(validate(createAccount.validationSchema), privateRoute, createAccount.controller);

// note
router.route('/:store_id/notes')
  .get(validate(listNotes.validationSchema), privateRoute, listNotes.controller)
  .post(validate(createNote.validationSchema), privateRoute, createNote.controller);

// reminder
router.route('/:store_id/reminders')
  .get(validate(listReminders.validationSchema), privateRoute, listReminders.controller)
  .post(validate(createReminder.validationSchema), privateRoute, createReminder.controller);

// stock transfer
router.route('/:store_id/stock-transfers')
  .get(validate(listStockTransfers.validationSchema), privateRoute, listStockTransfers.controller)
  .post(validate(createStockTransfer.validationSchema), privateRoute, createStockTransfer.controller);

// expense
router.route('/:store_id/expenses')
  .get(validate(listExpenses.validationSchema), privateRoute, listExpenses.controller);

// all transactions
router.route('/:store_id/all-transactions')
  .get(validate(listAllTransactions.validationSchema), privateRoute, listAllTransactions.controller);

// party stores
router.route('/:store_id/party-stores')
  .get(validate(listPartyStores.validationSchema), privateRoute, listPartyStores.controller);

// employee
router.route('/:store_id/employees')
  .get(validate(listEmployees.validationSchema), privateRoute, withDatabase(listEmployees.controller))
  .post(validate(createEmployee.validationSchema), privateRoute, withDatabase(createEmployee.controller));

// day book
router.route('/:store_id/day-book')
  .get(validate(getDayBook.validationSchema), privateRoute, withDatabase(getDayBook.controller));

// party csv export
router.route('/:store_id/export-party-csv')
  .get(validate(exportPartyCsv.validationSchema), privateRoute, withDatabase(exportPartyCsv.controller));

router.route('/:store_id/reports/inventory-stock-movement/export')
  .get(validate(exportInventoryStockMovementReport.validationSchema), privateRoute, withDatabase(exportInventoryStockMovementReport.controller));

router.route('/:store_id/reports/monthly-product-sales/export')
  .get(validate(exportMonthlyProductSalesReport.validationSchema), privateRoute, withDatabase(exportMonthlyProductSalesReport.controller));

router.route('/:store_id/reports/product-wise-sale/export')
  .get(validate(exportProductWiseSaleReport.validationSchema), privateRoute, withDatabase(exportProductWiseSaleReport.controller));

module.exports = router;
