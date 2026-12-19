const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const AWS = require('@/service/aws');
const FileStorage = require('@/service/fileStorage');
const ServerError = require('@/utils/serverError');

// Delete Product Image

exports.validationSchema = {
  params: Joi.object({
    product_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    image: Joi.string().required(),
  }),
};

/**
 *
 * @param {AppRequest} req
 * @param {DatabaseClient} db
 */

exports.controller = async (req, res, next, db) => {
  const { product_id } = req.params;
  const { image } = req.query;

  const key = AWS.resolveS3Key(image);

  const deleted = await db.queryOne(`
    DELETE FROM product_images
    WHERE product_id = $2 AND (image = $1 OR image = $3)
    RETURNING *
  `, [image, product_id, key]);

  if (!deleted) throw new ServerError('NOT_FOUND', 'Product image not found');

  if (key.includes('/')) {
    await AWS.deleteFromS3(key);
  } else {
    FileStorage.delete(key);
  }

  res.status(204).end();
};
