const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    product_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    store_id: Schema.uuid().required(),
    show_on_web: Joi.boolean().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { product_id } = req.params;
  const { store_id, show_on_web } = req.body;

  req.user.generalPermissionCheck('product.web_visibility.update');
  req.user.permissionCheck(store_id, 'product.web_visibility.update');

  const updated = await db.namedQueryOne(`
    UPDATE product_store_details
    SET show_on_web = $show_on_web, updated_by = $updated_by, updated_at = CURRENT_TIMESTAMP
    WHERE product_id = $product_id AND store_id = $store_id AND is_active = true
    RETURNING product_id, store_id, show_on_web
  `, {
    product_id,
    store_id,
    show_on_web,
    updated_by: req.user.id,
  });

  if (!updated) {
    throw new ServerError('NOT_FOUND', 'Product not found in this store');
  }

  res.status(200).json(updated);
};
