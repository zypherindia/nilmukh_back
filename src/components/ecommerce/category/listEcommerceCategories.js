const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { PRODUCT_TYPE_VALUES } = require('@/components/product/category/productCategoryType.helper');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    parent_id: Schema.uuid().allow(null).optional(),
    id: Schema.uuid().optional(),
    slug: Joi.string().max(255).allow('').optional(),
    product_type: Joi.string().valid(...PRODUCT_TYPE_VALUES).optional(),
    category_type_id: Schema.uuid().optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, parent_id, id, slug, product_type, category_type_id } = req.customQuery;

  try {
    let query = `
      SELECT
        pc.id,
        pc.name,
        pc.description,
        pc.slug,
        pc.seo_title,
        pc.seo_description,
        pc.parent_id,
        pc.product_type,
        pc.category_type_id,
        pc.store_id,
        pc.created_at,
        pc.updated_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id', pci.id,
              'image', pci.image,
              'is_primary', pci.is_primary
            )
            ORDER BY pci.is_primary DESC, pci.created_at ASC
          ) FILTER (WHERE pci.id IS NOT NULL),
          '[]'
        ) AS images
      FROM product_categories pc
      LEFT JOIN product_category_images pci ON pci.product_category_id = pc.id
      WHERE pc.store_id = $1
        AND pc.is_active = true
    `;
    const params = [store_id];

    if (slug) {
      params.push(String(slug).trim());
      query += ` AND pc.slug = $${params.length}`;
    } else if (id) {
      params.push(id);
      query += ` AND pc.id = $${params.length}`;
    } else if (parent_id) {
      params.push(parent_id);
      query += ` AND pc.parent_id = $${params.length}`;
      query += ` AND EXISTS (
        SELECT 1 FROM product_categories parent
        WHERE parent.id = $${params.length} AND parent.is_active = true
      )`;
    } else {
      query += ' AND pc.parent_id IS NULL';
    }

    if (category_type_id) {
      params.push(category_type_id);
      query += ` AND pc.category_type_id = $${params.length}`;
    } else if (product_type) {
      params.push(product_type);
      query += ` AND pc.product_type = $${params.length}::product_type`;
    }

    query += ' GROUP BY pc.id ORDER BY pc.name ASC';

    const categories = await db.queryAll(query, params);

    res.status(200).json(categories);
  } catch (error) {
    next(error);
  }
};
