const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute, isRootUser } = require('@/middleware/auth');

const listRoles = require('@/components/role/listRoles');
const getRole = require('@/components/role/getRole');
const createRole = require('@/components/role/createRole');
const updateRole = require('@/components/role/updateRole');
const deleteRole = require('@/components/role/deleteRole');
const updateRolePermissions = require('@/components/role/updateRolePermissions');

const router = express.Router();

router.route('/')
  .get(privateRoute, listRoles.controller)
  .post(validate(createRole.validationSchema), privateRoute, isRootUser, createRole.controller);

router.route('/:role_id/permissions')
  .get(validate(getRole.validationSchema), privateRoute, getRole.controller)
  .put(validate(updateRolePermissions.validationSchema), privateRoute, isRootUser, updateRolePermissions.controller);

router.route('/:role_id')
  .get(validate(getRole.validationSchema), privateRoute, getRole.controller)
  .put(validate(updateRole.validationSchema), privateRoute, isRootUser, updateRole.controller)
  .delete(validate(deleteRole.validationSchema), privateRoute, isRootUser, deleteRole.controller);

module.exports = router;
