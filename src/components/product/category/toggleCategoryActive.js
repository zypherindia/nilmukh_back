const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');

exports.validationSchema = {
  params: Joi.object({
    category_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    is_active: Joi.boolean().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { category_id } = req.params;
  const { is_active } = req.body;

  const category = await db.queryOne(
    'SELECT id, store_id FROM product_categories WHERE id = $1',
    [category_id],
  );
  if (!category) throw new ServerError('NOT_FOUND', 'Product Category not found');

  req.user.generalPermissionCheck('category.status.update');
  req.user.permissionCheck(category.store_id, 'category.status.update');

  const updated = await db.namedQueryOne(`
    UPDATE product_categories
    SET is_active = $is_active, updated_at = CURRENT_TIMESTAMP
    WHERE id = $category_id
    RETURNING id, store_id, is_active
  `, { category_id, is_active });

  res.status(200).json(updated);
};
