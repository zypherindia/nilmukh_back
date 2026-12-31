const express = require('express');
const { validate } = require('@/utils/validationHelper');
const withDatabase = require('@/utils/withDatabase');
const ecommerceCustomerRoute = require('@/middleware/auth/ecommerceCustomerRoute');

const listEcommerceCategories = require('@/components/ecommerce/category/listEcommerceCategories');
const listEcommerceProducts = require('@/components/ecommerce/product/listEcommerceProducts');
const listNewArrivalProducts = require('@/components/ecommerce/product/listNewArrivalProducts');
const listEcommerceProductTypes = require('@/components/ecommerce/product/listEcommerceProductTypes');
const listEcommerceCollections = require('@/components/ecommerce/collection/listEcommerceCollections');
const listSearchSuggestions = require('@/components/ecommerce/search/listSearchSuggestions');
const getEcommerceProduct = require('@/components/ecommerce/product/getEcommerceProduct');
const listSimilarEcommerceProducts = require('@/components/ecommerce/product/listSimilarEcommerceProducts');
const listBatchSimilarEcommerceProducts = require('@/components/ecommerce/product/listBatchSimilarEcommerceProducts');

const checkMobile = require('@/components/ecommerce/auth/checkMobile');
const sendOtp = require('@/components/ecommerce/auth/sendOtp');
const verifyOtp = require('@/components/ecommerce/auth/verifyOtp');
const completeRegistration = require('@/components/ecommerce/auth/completeRegistration');
const quickContinue = require('@/components/ecommerce/auth/quickContinue');
const loginWithPassword = require('@/components/ecommerce/auth/loginWithPassword');
const resetPassword = require('@/components/ecommerce/auth/resetPassword');
const getProfile = require('@/components/ecommerce/auth/getProfile');
const updateProfile = require('@/components/ecommerce/auth/updateProfile');
const logout = require('@/components/ecommerce/auth/logout');
const listCustomerAddresses = require('@/components/ecommerce/address/listCustomerAddresses');
const listMyAddresses = require('@/components/ecommerce/address/listMyAddresses');
const createCustomerAddress = require('@/components/ecommerce/address/createCustomerAddress');
const updateCustomerAddress = require('@/components/ecommerce/address/updateCustomerAddress');
const listCountries = require('@/components/location/listCountries');
const listStates = require('@/components/location/listStates');
const listCities = require('@/components/location/listCities');
const listCart = require('@/components/ecommerce/cart/listCart');
const upsertCartItem = require('@/components/ecommerce/cart/upsertCartItem');
const clearCart = require('@/components/ecommerce/cart/clearCart');
const mergeGuestCart = require('@/components/ecommerce/cart/mergeGuestCart');
const listAvailableCoupons = require('@/components/ecommerce/coupon/listAvailableCoupons');
const listGuestAvailableCoupons = require('@/components/ecommerce/coupon/listGuestAvailableCoupons');
const validateCoupon = require('@/components/ecommerce/coupon/validateCoupon');
const validateGuestCoupon = require('@/components/ecommerce/coupon/validateGuestCoupon');
const applyCartCoupon = require('@/components/ecommerce/coupon/applyCartCoupon');
const removeCartCoupon = require('@/components/ecommerce/coupon/removeCartCoupon');
const checkoutSummary = require('@/components/ecommerce/checkout/checkoutSummary');
const createPaymentOrder = require('@/components/ecommerce/payment/createPaymentOrder');
const verifyPayment = require('@/components/ecommerce/payment/verifyPayment');
const razorpayWebhook = require('@/components/ecommerce/payment/razorpayWebhook');
const getPaymentReceipt = require('@/components/ecommerce/payment/getPaymentReceipt');
const getCustomerOrder = require('@/components/ecommerce/order/getCustomerOrder');
const listCustomerOrderItems = require('@/components/ecommerce/order/listCustomerOrderItems');
const listCustomerOrders = require('@/components/ecommerce/order/listCustomerOrders');
const updateCustomerOrderShippingAddress = require('@/components/ecommerce/order/updateCustomerOrderShippingAddress');
const downloadCustomerOrderInvoice = require('@/components/ecommerce/order/downloadCustomerOrderInvoice');
const downloadEyolizOrderInvoice = require('@/components/ecommerce/order/downloadEyolizOrderInvoice');
const downloadCustomerOrderProductPhotos = require('@/components/ecommerce/order/downloadCustomerOrderProductPhotos');
const listProductReviews = require('@/components/ecommerce/review/listProductReviews');
const listAllReviews = require('@/components/ecommerce/review/listAllReviews');
const getReviewById = require('@/components/ecommerce/review/getReviewById');
const getOrderReviews = require('@/components/ecommerce/review/getOrderReviews');
const upsertOrderReviews = require('@/components/ecommerce/review/upsertOrderReviews');
const uploadReviewMedia = require('@/components/ecommerce/review/uploadReviewMedia');
const reviewMediaUpload = require('@/middleware/multer/reviewMediaUpload');

const router = express.Router();

router.route('/product-categories')
  .get(
    validate(listEcommerceCategories.validationSchema),
    withDatabase(listEcommerceCategories.controller),
  );

router.route('/collections')
  .get(
    validate(listEcommerceCollections.validationSchema),
    withDatabase(listEcommerceCollections.controller),
  );

router.route('/products')
  .get(
    validate(listEcommerceProducts.validationSchema),
    withDatabase(listEcommerceProducts.controller),
  );

router.route('/product-types')
  .get(
    validate(listEcommerceProductTypes.validationSchema),
    withDatabase(listEcommerceProductTypes.controller),
  );

router.route('/search/suggestions')
  .get(
    validate(listSearchSuggestions.validationSchema),
    withDatabase(listSearchSuggestions.controller),
  );

router.route('/products/new-arrivals')
  .get(
    validate(listNewArrivalProducts.validationSchema),
    withDatabase(listNewArrivalProducts.controller),
  );

router.route('/products/similar/batch')
  .post(
    validate(listBatchSimilarEcommerceProducts.validationSchema),
    withDatabase(listBatchSimilarEcommerceProducts.controller),
  );

router.route('/products/:slug/similar')
  .get(
    validate(listSimilarEcommerceProducts.validationSchema),
    withDatabase(listSimilarEcommerceProducts.controller),
  );

router.route('/products/:slug/reviews')
  .get(
    validate(listProductReviews.validationSchema),
    withDatabase(listProductReviews.controller),
  );

router.route('/products/:slug')
  .get(
    validate(getEcommerceProduct.validationSchema),
    withDatabase(getEcommerceProduct.controller),
  );

router.route('/reviews')
  .get(
    validate(listAllReviews.validationSchema),
    withDatabase(listAllReviews.controller),
  );

router.route('/reviews/media')
  .post(
    ecommerceCustomerRoute,
    reviewMediaUpload.single('file'),
    uploadReviewMedia.controller,
  );

router.route('/reviews/:review_id')
  .get(
    validate(getReviewById.validationSchema),
    withDatabase(getReviewById.controller),
  );

router.route('/auth/check-mobile')
  .post(
    validate(checkMobile.validationSchema),
    withDatabase(checkMobile.controller),
  );

router.route('/auth/login')
  .post(
    validate(loginWithPassword.validationSchema),
    withDatabase(loginWithPassword.controller),
  );

router.route('/auth/send-otp')
  .post(
    validate(sendOtp.validationSchema),
    withDatabase(sendOtp.controller),
  );

router.route('/auth/verify-otp')
  .post(
    validate(verifyOtp.validationSchema),
    withDatabase(verifyOtp.controller),
  );

router.route('/auth/reset-password')
  .post(
    validate(resetPassword.validationSchema),
    withDatabase(resetPassword.controller),
  );

router.route('/auth/register')
  .post(
    validate(completeRegistration.validationSchema),
    withDatabase(completeRegistration.controller),
  );

router.route('/auth/quick-continue')
  .post(
    validate(quickContinue.validationSchema),
    withDatabase(quickContinue.controller),
  );

router.route('/auth/me')
  .get(
    ecommerceCustomerRoute,
    withDatabase(getProfile.controller),
  );

router.route('/auth/profile')
  .patch(
    ecommerceCustomerRoute,
    validate(updateProfile.validationSchema),
    withDatabase(updateProfile.controller),
  );

router.route('/auth/logout')
  .post(
    ecommerceCustomerRoute,
    withDatabase(logout.controller),
  );

router.route('/addresses')
  .get(
    ecommerceCustomerRoute,
    withDatabase(listMyAddresses.controller),
  );

router.route('/addresses/party/:party_id')
  .get(
    ecommerceCustomerRoute,
    validate(listCustomerAddresses.validationSchema),
    withDatabase(listCustomerAddresses.controller),
  )
  .post(
    ecommerceCustomerRoute,
    validate(createCustomerAddress.validationSchema),
    withDatabase(createCustomerAddress.controller),
  );

router.route('/addresses/party/:party_id/:address_id')
  .patch(
    ecommerceCustomerRoute,
    validate(updateCustomerAddress.validationSchema),
    withDatabase(updateCustomerAddress.controller),
  );

router.route('/location/countries')
  .get(
    validate(listCountries.validationSchema),
    withDatabase(listCountries.controller),
  );

router.route('/location/states')
  .get(
    validate(listStates.validationSchema),
    withDatabase(listStates.controller),
  );

router.route('/location/cities')
  .get(
    validate(listCities.validationSchema),
    withDatabase(listCities.controller),
  );

router.route('/cart')
  .get(
    ecommerceCustomerRoute,
    withDatabase(listCart.controller),
  )
  .post(
    ecommerceCustomerRoute,
    validate(upsertCartItem.validationSchema),
    withDatabase(upsertCartItem.controller),
  )
  .delete(
    ecommerceCustomerRoute,
    withDatabase(clearCart.controller),
  );

router.route('/cart/merge')
  .post(
    ecommerceCustomerRoute,
    validate(mergeGuestCart.validationSchema),
    withDatabase(mergeGuestCart.controller),
  );

router.route('/coupons/available')
  .get(
    ecommerceCustomerRoute,
    withDatabase(listAvailableCoupons.controller),
  );

router.route('/coupons/guest/available')
  .post(
    validate(listGuestAvailableCoupons.validationSchema),
    withDatabase(listGuestAvailableCoupons.controller),
  );

router.route('/coupons/validate')
  .post(
    ecommerceCustomerRoute,
    validate(validateCoupon.validationSchema),
    withDatabase(validateCoupon.controller),
  );

router.route('/coupons/guest/validate')
  .post(
    validate(validateGuestCoupon.validationSchema),
    withDatabase(validateGuestCoupon.controller),
  );

router.route('/cart/coupon')
  .post(
    ecommerceCustomerRoute,
    validate(applyCartCoupon.validationSchema),
    withDatabase(applyCartCoupon.controller),
  )
  .delete(
    ecommerceCustomerRoute,
    withDatabase(removeCartCoupon.controller),
  );

router.route('/checkout')
  .post(
    ecommerceCustomerRoute,
    validate(checkoutSummary.validationSchema),
    withDatabase(checkoutSummary.controller),
  );

router.route('/payments/create-order')
  .post(
    ecommerceCustomerRoute,
    validate(createPaymentOrder.validationSchema),
    withDatabase(createPaymentOrder.controller),
  );

router.route('/payments/verify')
  .post(
    ecommerceCustomerRoute,
    validate(verifyPayment.validationSchema),
    withDatabase(verifyPayment.controller),
  );

router.route('/payments/webhook')
  .post(
    validate(razorpayWebhook.validationSchema),
    withDatabase(razorpayWebhook.controller),
  );

router.route('/orders/:order_id/payment-receipt')
  .get(
    ecommerceCustomerRoute,
    validate(getPaymentReceipt.validationSchema),
    withDatabase(getPaymentReceipt.controller),
  );

router.route('/orders')
  .get(
    ecommerceCustomerRoute,
    withDatabase(listCustomerOrders.controller),
  );

router.route('/orders/:order_id/items')
  .get(
    ecommerceCustomerRoute,
    validate(listCustomerOrderItems.validationSchema),
    withDatabase(listCustomerOrderItems.controller),
  );

router.route('/orders/:order_id/reviews')
  .get(
    ecommerceCustomerRoute,
    validate(getOrderReviews.validationSchema),
    withDatabase(getOrderReviews.controller),
  )
  .post(
    ecommerceCustomerRoute,
    validate(upsertOrderReviews.validationSchema),
    withDatabase(upsertOrderReviews.controller),
  )
  .put(
    ecommerceCustomerRoute,
    validate(upsertOrderReviews.validationSchema),
    withDatabase(upsertOrderReviews.controller),
  );

router.route('/orders/:order_id/shipping-address')
  .put(
    ecommerceCustomerRoute,
    validate(updateCustomerOrderShippingAddress.validationSchema),
    withDatabase(updateCustomerOrderShippingAddress.controller),
  );

router.route('/orders/:order_id')
  .get(
    ecommerceCustomerRoute,
    validate(getCustomerOrder.validationSchema),
    withDatabase(getCustomerOrder.controller),
  );

router.route('/orders/:order_id/product-photos')
  .get(
    ecommerceCustomerRoute,
    validate(downloadCustomerOrderProductPhotos.validationSchema),
    withDatabase(downloadCustomerOrderProductPhotos.controller),
  );

router.route('/orders/:order_id/invoice')
  .get(
    ecommerceCustomerRoute,
    validate(downloadCustomerOrderInvoice.validationSchema),
    withDatabase(downloadCustomerOrderInvoice.controller),
  );

/** Eyoliz storefront — separate PDF design */
router.route('/orders/:order_id/invoice-eyoliz')
  .get(
    ecommerceCustomerRoute,
    validate(downloadEyolizOrderInvoice.validationSchema),
    withDatabase(downloadEyolizOrderInvoice.controller),
  );

module.exports = router;
