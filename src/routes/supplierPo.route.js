const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute } = require('@/middleware/auth');

const createSupplierPo = require('@/components/supplierPo/createSupplierPo');
const listSupplierPo = require('@/components/supplierPo/listSupplierPo');
const getSupplierPo = require('@/components/supplierPo/getSupplierPo');
const deleteSupplierPo = require('@/components/supplierPo/deleteSupplierPo');

const router = express.Router();

router.route('/')
  .post(validate(createSupplierPo.validationSchema), privateRoute, createSupplierPo.controller)
  .get(validate(listSupplierPo.validationSchema), privateRoute, listSupplierPo.controller);

router.route('/:po_id')
  .get(validate(getSupplierPo.validationSchema), privateRoute, getSupplierPo.controller)
  .delete(validate(deleteSupplierPo.validationSchema), privateRoute, deleteSupplierPo.controller);

module.exports = router;
