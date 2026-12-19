const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute, isRootUser } = require('@/middleware/auth');

const createProductCategory = require('@/components/product/category/createProductCategory');
const listProductCategories = require('@/components/product/category/listProductCategories');
const updateProductCategory = require('@/components/product/category/updateProductCategory');
const toggleCategoryActive = require('@/components/product/category/toggleCategoryActive');
const withDatabase = require('@/utils/withDatabase');
const addProductCategoryImage = require('@/components/product/category/image/addProductCategoryImage');
const deleteProductCategoryImage = require('@/components/product/category/image/deleteProductCategoryImage');

const router = express.Router();

router.route('/')
  .get(validate(listProductCategories.validationSchema), privateRoute, listProductCategories.controller)
  .post(validate(createProductCategory.validationSchema), privateRoute, isRootUser, createProductCategory.controller);

router.route('/:category_id')
  .put(validate(updateProductCategory.validationSchema), privateRoute, isRootUser, updateProductCategory.controller);

router.route('/:category_id/active')
  .patch(validate(toggleCategoryActive.validationSchema), privateRoute, withDatabase(toggleCategoryActive.controller));

router.route('/:category_id/images')
  .post(validate(addProductCategoryImage.validationSchema), privateRoute, isRootUser, addProductCategoryImage.controller)
  .delete(validate(deleteProductCategoryImage.validationSchema), privateRoute, isRootUser, deleteProductCategoryImage.controller);

module.exports = router;
