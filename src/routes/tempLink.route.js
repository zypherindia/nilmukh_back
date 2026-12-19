const express = require("express");
const { validate } = require("@/utils/validationHelper");
const withDatabase = require("@/utils/withDatabase");

const getTempLinkItems = require("@/components/party/temp_link/getTempLinkItems");
const updateTempLinkItems = require("@/components/party/temp_link/updateTempLinkItems");
const sendTempLinkOtp = require("@/components/party/temp_link/sendTempLinkOtp");
const verifyTempLinkOtp = require("@/components/party/temp_link/verifyTempLinkOtp");

const router = express.Router();


router
  .route("/items")
  .get(validate(getTempLinkItems.validationSchema), withDatabase(getTempLinkItems.controller))
  .patch(validate(updateTempLinkItems.validationSchema), withDatabase(updateTempLinkItems.controller));

router
  .route("/send-otp")
  .post(validate(sendTempLinkOtp.validationSchema), withDatabase(sendTempLinkOtp.controller));

router
  .route("/verify-otp")
  .post(validate(verifyTempLinkOtp.validationSchema), withDatabase(verifyTempLinkOtp.controller));

module.exports = router;

