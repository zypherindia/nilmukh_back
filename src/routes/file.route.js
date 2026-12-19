const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { validateToken, privateRoute } = require('@/middleware/auth');
const uploadFile = require('@/middleware/multer/fileUpload');

const fileUpload = require('@/components/files/uploadFile');
const getImageDataUrl = require('@/components/files/getImageDataUrl');

const router = express.Router();

router.route('/uploads')
  .post(validateToken, uploadFile.single('file'), fileUpload.controller);

router.route('/image-data')
  .get(validate(getImageDataUrl.validationSchema), privateRoute, getImageDataUrl.controller);

module.exports = router;
