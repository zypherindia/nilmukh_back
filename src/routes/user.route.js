const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute, isRootUser } = require('@/middleware/auth');
const withDatabase = require('@/utils/withDatabase');

const createUser = require('@/components/user/createUser');
const listUsers = require('@/components/user/listUsers');
const getUser = require('@/components/user/getUser');
const updateUser = require('@/components/user/updateUser');
const updateUserPermissions = require('@/components/user/updateUserPermissions');
const updateUserWhatsappNotify = require('@/components/user/updateUserWhatsappNotify');
const listActiveSessions = require('@/components/user/listActiveSessions');

const router = express.Router();

router.route('/')
  .get(validate(listUsers.validationSchema), privateRoute, listUsers.controller)
  .post(validate(createUser.validationSchema), privateRoute, createUser.controller);

router.route('/active-sessions')
  .get(privateRoute, isRootUser, withDatabase(listActiveSessions.controller));

router.route('/:user_id')
  .get(validate(getUser.validationSchema), privateRoute, getUser.controller)
  .put(validate(updateUser.validationSchema), privateRoute, updateUser.controller);

router.route('/:user_id/permissions')
  .put(validate(updateUserPermissions.validationSchema), privateRoute, updateUserPermissions.controller);

router.route('/:user_id/whatsapp-notify')
  .patch(validate(updateUserWhatsappNotify.validationSchema), privateRoute, updateUserWhatsappNotify.controller);

module.exports = router;
