const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const AWS = require('@/service/aws');

// Add Product Image

exports.validationSchema = {
  params: Joi.object({
    product_id: Schema.uuid().required(),
  }),

  body: Joi.object({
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
  const { image } = req.body;

  req.user.generalPermissionCheck('product.create');

  const newProductImage = await db.namedQueryOne(`
    INSERT INTO product_images (product_id, image)
    VALUES ($product_id, $image)
    RETURNING *
  `, { product_id, image });

  res.status(200).json(newProductImage);
};
