const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute } = require('@/middleware/auth');
const withDatabase = require('@/utils/withDatabase');

const listStates = require('@/components/location/listStates');
const listCities = require('@/components/location/listCities');

const router = express.Router();

router.get('/states', validate(listStates.validationSchema), privateRoute, withDatabase(listStates.controller));
router.get('/cities', validate(listCities.validationSchema), privateRoute, withDatabase(listCities.controller));

module.exports = router;
