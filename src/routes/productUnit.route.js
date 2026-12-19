const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute } = require('@/middleware/auth');

const createProductUnit = require('@/components/product/unit/createProductUnit');
const listProductUnits = require('@/components/product/unit/listProductUnits');
const updateProductUnit = require('@/components/product/unit/updateProductUnit');
const deleteProductUnit = require('@/components/product/unit/deleteProductUnit');

const router = express.Router();

router.route('/')
  .get(validate(listProductUnits.validationSchema), privateRoute, listProductUnits.controller)
  .post(validate(createProductUnit.validationSchema), privateRoute, createProductUnit.controller);

router.route('/:unit_id')
  .put(validate(updateProductUnit.validationSchema), privateRoute, updateProductUnit.controller)
  .delete(validate(deleteProductUnit.validationSchema), privateRoute, deleteProductUnit.controller);

module.exports = router;
