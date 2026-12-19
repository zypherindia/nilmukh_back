const Joi = require('joi');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const AWS = require('@/service/aws');
const Vars = require('@/config/var');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  query: Joi.object({
    ref: Joi.string().min(1).required(),
  }),
};

exports.controller = async (req, res) => {
  const key = AWS.resolveS3Key(req.customQuery.ref);
  if (!key) throw new ServerError('INVALID_DATA', 'Invalid image reference');

  try {
    const command = new GetObjectCommand({
      Bucket: Vars.aws.s3.bucket,
      Key: key,
    });

    const url = await getSignedUrl(AWS.s3, command, { expiresIn: 300 });

    return res.status(200).json({ url });
  } catch (err) {
    if (err instanceof ServerError) throw err;
    throw new ServerError('NOT_FOUND', 'Image not found');
  }
};
