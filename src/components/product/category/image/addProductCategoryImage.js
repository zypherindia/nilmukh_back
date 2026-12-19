const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    category_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    image: Joi.string().required(),
    is_primary: Joi.boolean().default(false),
  }),
};

exports.controller = async (req, res, next) => {
  const { category_id } = req.params;
  const { image, is_primary } = req.body;

  const db = await Database.getConnection();

  try {
    await db.query('BEGIN');

    if (is_primary) {
      await db.query(
        'UPDATE product_category_images SET is_primary = false WHERE product_category_id = $1',
        [category_id],
      );
    }

    const categoryImage = await db.namedQueryOne(`
      INSERT INTO product_category_images (product_category_id, image, is_primary)
      VALUES ($category_id, $image, $is_primary)
      RETURNING *
    `, { category_id, image, is_primary });

    await db.query('COMMIT');

    res.status(200).json(categoryImage);
  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  } finally {
    db.release();
  }
};
