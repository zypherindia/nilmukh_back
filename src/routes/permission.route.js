const express = require('express');
const { privateRoute } = require('@/middleware/auth');
const listPermissions = require('@/components/permission/listPermissions');

const router = express.Router();

router.get('/', privateRoute, listPermissions.controller);

module.exports = router;
