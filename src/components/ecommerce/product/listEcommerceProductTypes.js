const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { productTypeFromCategoryTypeName } = require('@/components/product/category/productCategoryType.helper');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.customQuery;

  try {
    const rows = await db.queryAll(
      `
        SELECT id, name, description
        FROM category_types
        WHERE store_id = $1
        ORDER BY name ASC
      `,
      [store_id],
    );

    const types = (rows ?? [])
      .map((row) => {
        const label = String(row.name || '').trim();
        if (!label) return null;

        const slug = productTypeFromCategoryTypeName(label) ?? label.toLowerCase();

        return {
          id: row.id,
          slug,
          label,
        };
      })
      .filter(Boolean);

    return res.status(200).json({ types });
  } catch (error) {
    next(error);
  }
};
