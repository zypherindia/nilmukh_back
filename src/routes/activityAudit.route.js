const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute } = require('@/middleware/auth');

const listActivityAudit = require('@/components/activityAudit/listActivityAudit');

const router = express.Router();

router.route('/')
  .get(validate(listActivityAudit.validationSchema), privateRoute, listActivityAudit.controller);

module.exports = router;

