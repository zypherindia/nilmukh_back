const path = require('path');
const AWS = require('@/service/aws');
const ServerError = require('@/utils/serverError');
const { mediaTypeFromKey } = require('./review.helper');

exports.controller = async (req, res, next) => {
  try {
    const { file } = req;
    if (!file) throw new ServerError('INVALID_DATA', 'File is required');

    const partyId = req.customer?.party_id;
    if (!partyId) throw new ServerError('UNAUTHORIZED', 'invalid token');

    const key = `reviews/${partyId}/${file.filename}`;
    await AWS.uploadFileToS3(file, key);

    return res.status(200).json({
      file: key,
      url: AWS.generateS3Url(key),
      media_type: mediaTypeFromKey(key),
      original_name: file.originalname || path.basename(file.filename),
    });
  } catch (error) {
    next(error);
  }
};
