const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute } = require('@/middleware/auth');

const createCategoryType = require('@/components/product/categoryType/createCategoryType');
const listCategoryTypes = require('@/components/product/categoryType/listCategoryTypes');
const updateCategoryType = require('@/components/product/categoryType/updateCategoryType');
const deleteCategoryType = require('@/components/product/categoryType/deleteCategoryType');

const router = express.Router();

router.route('/')
  .get(validate(listCategoryTypes.validationSchema), privateRoute, listCategoryTypes.controller)
  .post(validate(createCategoryType.validationSchema), privateRoute, createCategoryType.controller);

router.route('/:category_type_id')
  .put(validate(updateCategoryType.validationSchema), privateRoute, updateCategoryType.controller)
  .delete(validate(deleteCategoryType.validationSchema), privateRoute, deleteCategoryType.controller);

module.exports = router;
