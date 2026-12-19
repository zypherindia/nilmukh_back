const express = require('express');
const withDb = require('@/utils/withDatabase');
const { validate } = require('@/utils/validationHelper');

const getMeta = require('@/components/analytics/getMeta');
const topProducts = require('@/components/analytics/topProducts');
const topMonthlyProducts = require('@/components/analytics/topMonthlyProducts');
const getMonthlyValuation = require('@/components/analytics/getMonthlyValuation');
const listMonthlyValuationByStore = require('@/components/analytics/listMonthlyValuationByStore');

const { privateRoute } = require('@/middleware/auth');

const router = express.Router();

router.route('/meta')
  .get(privateRoute, withDb(getMeta.controller));

router.route('/top-products')
  .get(privateRoute, withDb(topProducts.controller));

router.route('/top-monthly-products')
  .get(validate(topMonthlyProducts.validationSchema), privateRoute, withDb(topMonthlyProducts.controller));

router.route('/monthly-valuation')
  .get(validate(getMonthlyValuation.validationSchema), privateRoute, withDb(getMonthlyValuation.controller));

router.route('/monthly-valuation/stores')
  .get(validate(listMonthlyValuationByStore.validationSchema), privateRoute, withDb(listMonthlyValuationByStore.controller));

module.exports = router;
