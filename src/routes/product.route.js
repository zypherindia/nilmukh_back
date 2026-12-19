const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute, isRootUser } = require('@/middleware/auth');
const withDatabase = require('@/utils/withDatabase');

const createProduct = require('@/components/product/createProduct');
const listProducts = require('@/components/product/listProducts');
const getProduct = require('@/components/product/getProduct');
const updateProduct = require('@/components/product/updateProduct');
const deleteProduct = require('@/components/product/deleteProduct');
const setProductPriority = require('@/components/product/setProductPriority');

const addProductImage = require('@/components/product/image/addProductImage');
const deleteProductImage = require('@/components/product/image/deleteProductImage');
const upload = require('@/middleware/multer/fileUpload');
const importProductsFromExcel = require('@/components/product/importProductsFromExcel');
const toggleProductShowOnWeb = require('@/components/product/toggleProductShowOnWeb');

const router = express.Router();


router.route('/')
  .get(validate(listProducts.validationSchema), privateRoute, withDatabase(listProducts.controller))
  .post(validate(createProduct.validationSchema), privateRoute, withDatabase(createProduct.controller));

router.route('/import-excel')
  .post(
    privateRoute,
    upload.single('file'),
    validate(importProductsFromExcel.validationSchema),
    withDatabase(importProductsFromExcel.controller),
  );

router.route('/:product_id')
  .get(validate(getProduct.validationSchema), privateRoute, getProduct.controller)
  .put(validate(updateProduct.validationSchema), privateRoute, withDatabase(updateProduct.controller))
  .delete(validate(deleteProduct.validationSchema), privateRoute, isRootUser, withDatabase(deleteProduct.controller));

router.route('/:product_id/priority')
  .patch(validate(setProductPriority.validationSchema), privateRoute, withDatabase(setProductPriority.controller));

router.route('/:product_id/show-on-web')
  .patch(validate(toggleProductShowOnWeb.validationSchema), privateRoute, withDatabase(toggleProductShowOnWeb.controller));

router.route('/:product_id/images')
  .post(validate(addProductImage.validationSchema), privateRoute, withDatabase(addProductImage.controller))
  .delete(validate(deleteProductImage.validationSchema), privateRoute, withDatabase(deleteProductImage.controller));

module.exports = router;
