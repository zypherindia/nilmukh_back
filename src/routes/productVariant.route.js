const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute } = require('@/middleware/auth');

const createProductVariant = require('@/components/product/variant/createProductVariant');
const listProductVariants = require('@/components/product/variant/listProductVariants');
const updateProductVariant = require('@/components/product/variant/updateProductVariant');
const deleteProductVariant = require('@/components/product/variant/deleteProductVariant');

const router = express.Router();

router.route('/')
  .get(validate(listProductVariants.validationSchema), privateRoute, listProductVariants.controller)
  .post(validate(createProductVariant.validationSchema), privateRoute, createProductVariant.controller);

router.route('/:variant_id')
  .put(validate(updateProductVariant.validationSchema), privateRoute, updateProductVariant.controller)
  .delete(validate(deleteProductVariant.validationSchema), privateRoute, deleteProductVariant.controller);

module.exports = router;

