const express = require('express');
const { validate } = require('@/utils/validationHelper');
const withDatabase = require('@/utils/withDatabase');

const listCoupons = require('@/components/coupon/listCoupons');
const getCoupon = require('@/components/coupon/getCoupon');
const createCoupon = require('@/components/coupon/createCoupon');
const updateCoupon = require('@/components/coupon/updateCoupon');
const toggleCouponActive = require('@/components/coupon/toggleCouponActive');
const deleteCoupon = require('@/components/coupon/deleteCoupon');

const router = express.Router({ mergeParams: true });

router
  .route('/')
  .get(validate(listCoupons.validationSchema), withDatabase(listCoupons.controller))
  .post(validate(createCoupon.validationSchema), withDatabase(createCoupon.controller));

router
  .route('/:coupon_id')
  .get(validate(getCoupon.validationSchema), withDatabase(getCoupon.controller))
  .put(validate(updateCoupon.validationSchema), withDatabase(updateCoupon.controller))
  .delete(validate(deleteCoupon.validationSchema), withDatabase(deleteCoupon.controller));

router
  .route('/:coupon_id/active')
  .patch(
    validate(toggleCouponActive.validationSchema),
    withDatabase(toggleCouponActive.controller),
  );

module.exports = router;
