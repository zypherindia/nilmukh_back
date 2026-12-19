const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute } = require('@/middleware/auth');
const withDatabase = require('@/utils/withDatabase');

const createStockCount = require('@/components/stock-counts/createStockCount');
const upsertStockCount = require('@/components/stock-counts/upsertStockCount');
const completeStockCount = require('@/components/stock-counts/completeStockCount');
const listStockCounts = require('@/components/stock-counts/listStockCounts');
const listAllProducts = require('@/components/stock-counts/listAllProducts');

const router = express.Router({ mergeParams: true });

router.route('/')
  .post(validate(createStockCount.validationSchema), privateRoute, withDatabase(createStockCount.controller))
  .get(validate(listStockCounts.validationSchema), privateRoute, withDatabase(listStockCounts.controller));

router.route('/:stock_count_id')
  .patch(validate(upsertStockCount.validationSchema), privateRoute, withDatabase(upsertStockCount.controller))
  .get(validate(listAllProducts.validationSchema), privateRoute, withDatabase(listAllProducts.controller))
  .put(validate(completeStockCount.validationSchema), privateRoute, withDatabase(completeStockCount.controller));

module.exports = router;
