const AWS = require('@/service/aws');
const ServerError = require('@/utils/serverError');

exports.controller = async (req, res) => {
  const { file } = req;
  if (!file) throw new ServerError('INVALID_DATA', 'File is required');

  const key = `uploads/${req.token.user_id}/${file.filename}`;

  await AWS.uploadFileToS3(file, key);

  res.status(200).json({
    file: key,
    url: AWS.generateS3Url(key),
  });
};
