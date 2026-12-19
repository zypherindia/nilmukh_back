const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const AWS = require('@/service/aws');
const FileStorage = require('@/service/fileStorage');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    category_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    image: Joi.string().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { category_id } = req.params;
  const { image } = req.query;

  const db = await Database.getConnection();

  try {
    const key = AWS.resolveS3Key(image);

    const deleted = await db.queryOne(`
      DELETE FROM product_category_images
      WHERE product_category_id = $2 AND (image = $1 OR image = $3)
      RETURNING *
    `, [image, category_id, key]);

    if (key.includes('/')) {
      await AWS.deleteFromS3(key);
    } else {
      FileStorage.delete(key);
    }

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
