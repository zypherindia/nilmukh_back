const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { productTypeFromCategoryTypeName } = require('@/components/product/category/productCategoryType.helper');

exports.validationSchema = {
  params: Joi.object({
    category_type_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    name: Joi.string().min(1).max(255).required(),
    description: Joi.string().max(500).allow('').default(''),
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { category_type_id } = req.params;
  const { name, description, store_id } = req.body;
  const db = await Database.getConnection();

  try {
    req.user.permissionCheck(store_id, 'category_type.update');

    await db.namedQueryOne(
      `
      UPDATE category_types
      SET
        name = $name,
        description = $description,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $category_type_id AND store_id = $store_id
      `,
      {
        category_type_id,
        store_id,
        name: String(name || '').trim(),
        description: description || '',
      },
    );

    const productType = productTypeFromCategoryTypeName(name);
    await db.query(
      `
      UPDATE product_categories
      SET product_type = $1::product_type, updated_at = CURRENT_TIMESTAMP
      WHERE category_type_id = $2
      `,
      [productType, category_type_id],
    );

    res.status(204).end();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
