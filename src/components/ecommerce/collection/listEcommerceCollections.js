const Joi = require('joi');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    id: Schema.uuid().optional(),
    slug: Joi.string().max(255).allow('').optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, id, slug } = req.customQuery;

  try {
    const params = [store_id];
    let where = 'c.store_id = $1';

    if (id) {
      params.push(id);
      where += ` AND c.id = $${params.length}`;
    }

    if (slug) {
      params.push(String(slug).trim());
      where += ` AND c.slug = $${params.length}`;
    }

    const rows = await db.queryAll(
      `
        SELECT
          c.id,
          c.store_id,
          c.name,
          c.slug,
          c.description,
          c.sequence,
          c.created_at,
          c.updated_at,
          COALESCE(
            (
              SELECT json_agg(
                json_build_object(
                  'id', ci.id,
                  'image', ci.image,
                  'is_primary', ci.is_primary
                )
                ORDER BY ci.is_primary DESC, ci.created_at ASC
              )
              FROM collection_images ci
              WHERE ci.collection_id = c.id
            ),
            '[]'::json
          ) AS images,
          COALESCE(
            (
              SELECT json_agg(
                json_build_object(
                  'id', pc.id,
                  'name', pc.name,
                  'slug', pc.slug,
                  'parent_id', pc.parent_id,
                  'category_type_id', pc.category_type_id,
                  'product_type', pc.product_type,
                  'images', COALESCE(
                    (
                      SELECT json_agg(
                        json_build_object(
                          'id', pci.id,
                          'image', pci.image,
                          'is_primary', pci.is_primary
                        )
                        ORDER BY pci.is_primary DESC, pci.created_at ASC
                      )
                      FROM product_category_images pci
                      WHERE pci.product_category_id = pc.id
                    ),
                    '[]'::json
                  )
                )
                ORDER BY pc.name ASC
              )
              FROM collection_category_mapping m
              INNER JOIN product_categories pc ON pc.id = m.category_id
              WHERE m.collection_id = c.id
                AND pc.is_active = true
            ),
            '[]'::json
          ) AS categories
        FROM collections c
        WHERE ${where}
        ORDER BY c.sequence ASC NULLS LAST, c.name ASC
      `,
      params,
    );

    const collections = (rows ?? []).map((row) => ({
      id: row.id,
      store_id: row.store_id,
      name: row.name,
      slug: row.slug,
      description: row.description || '',
      sequence: row.sequence ?? null,
      images: row.images || [],
      categories: row.categories || [],
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));

    return res.status(200).json({ collections });
  } catch (error) {
    next(error);
  }
};
