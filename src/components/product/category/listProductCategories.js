const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { PRODUCT_TYPE_VALUES } = require('./productCategoryType.helper');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().optional(),
    parent_id: Schema.uuid().allow(null).optional(),
    product_type: Joi.string().valid(...PRODUCT_TYPE_VALUES).optional(),
    category_type_id: Schema.uuid().optional(),
    is_active: Joi.boolean().optional(),
  }),
};
exports.controller = async (req, res, next) => {
  const { store_id, parent_id, product_type, category_type_id, is_active } = req.customQuery;
  const db = await Database.getConnection();

  try {
    let query = `
      SELECT
        pc.*,
        CASE WHEN ct.id IS NULL THEN NULL ELSE
          json_build_object('id', ct.id, 'name', ct.name, 'description', ct.description)
        END AS category_type,
        COALESCE(
          json_agg(
            json_build_object(
              'id', pci.id,
              'image', pci.image,
              'is_primary', pci.is_primary,
              'created_at', pci.created_at
            )
            ORDER BY pci.is_primary DESC, pci.created_at ASC
          ) FILTER (WHERE pci.id IS NOT NULL),
          '[]'
        ) AS images
      FROM product_categories pc
      LEFT JOIN category_types ct ON ct.id = pc.category_type_id
      LEFT JOIN product_category_images pci ON pci.product_category_id = pc.id
      WHERE TRUE
    `;
    const params = [];

    if (store_id) {
      params.push(store_id);
      query += ` AND pc.store_id = $${params.length}`;
    }

    if (parent_id) {
      params.push(parent_id);
      query += ` AND pc.parent_id = $${params.length}`;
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

    if (is_active === true || is_active === false) {
      params.push(is_active);
      query += ` AND pc.is_active = $${params.length}`;
    }

    query += ' GROUP BY pc.id, ct.id, ct.name, ct.description ORDER BY pc.name ASC';

    const categories = await db.queryAll(query, params);

    res.status(200).json(categories);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
