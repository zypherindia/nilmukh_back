const express = require('express');
const { validate } = require('@/utils/validationHelper');

const createAngadiya = require('@/components/angadiya/createAngadiya');
const listAngadiyas = require('@/components/angadiya/listAngadiyas');
const cancelAngadiya = require('@/components/angadiya/cancelAngadiya');
const approveAngadiya = require('@/components/angadiya/approveAngadiya');

const router = express.Router({ mergeParams: true });

router.route('/')
  .get(validate(listAngadiyas.validationSchema), listAngadiyas.controller)
  .post(validate(createAngadiya.validationSchema), createAngadiya.controller);

router.route('/:id/cancel')
  .put(validate(cancelAngadiya.validationSchema), cancelAngadiya.controller);

router.route('/:id/approve')
  .post(validate(approveAngadiya.validationSchema), approveAngadiya.controller);

module.exports = router;
