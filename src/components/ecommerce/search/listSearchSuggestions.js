const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const {
  ROOT_CATEGORY_JOINS,
  ECOMMERCE_ACTIVE_CATEGORY_WHERE,
} = require('@/components/product/category/productCategoryType.helper');

const MIN_QUERY_LENGTH = 2;
const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 12;

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    q: Joi.string().trim().min(MIN_QUERY_LENGTH).max(255).required(),
    limit: Joi.number().integer().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, q, limit = DEFAULT_LIMIT } = req.customQuery;

  try {
    const pm = Database.parameter();
    const queryParam = pm.i(q);
    const storeParam = pm.i(store_id);
    const limitParam = pm.i(Number(limit) || DEFAULT_LIMIT);

    const rows = await db.queryAll(`
      WITH ranked AS (
        SELECT
          p.id,
          p.slug,
          COALESCE(NULLIF(TRIM(p.product_title), ''), p.name) AS label,
          COALESCE(spc.name, pc.name) AS category_name,
          (
            SELECT pi.image
            FROM product_images pi
            WHERE pi.product_id = p.id
            ORDER BY pi.sequence_no ASC, pi.id ASC
            LIMIT 1
          ) AS image,
          GREATEST(
            similarity(COALESCE(p.product_title, ''), ${queryParam}),
            similarity(COALESCE(p.name, ''), ${queryParam}),
            similarity(COALESCE(p.slug, ''), ${queryParam}),
            similarity(COALESCE(pc.name, ''), ${queryParam}),
            similarity(COALESCE(spc.name, ''), ${queryParam})
          ) AS score
        FROM products p
        INNER JOIN product_store_details psd
          ON psd.product_id = p.id
          AND psd.store_id = ${storeParam}
          AND psd.is_active = true
          AND psd.show_on_web = true
        LEFT JOIN product_categories pc ON pc.id = psd.category_id
        LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
        ${ROOT_CATEGORY_JOINS}
        WHERE p.is_raw_product = false
          AND p.slug IS NOT NULL
          AND ${ECOMMERCE_ACTIVE_CATEGORY_WHERE}
          AND (
            p.product_title ILIKE '%' || ${queryParam} || '%'
            OR p.name ILIKE '%' || ${queryParam} || '%'
            OR p.slug ILIKE '%' || ${queryParam} || '%'
            OR pc.name ILIKE '%' || ${queryParam} || '%'
            OR spc.name ILIKE '%' || ${queryParam} || '%'
            OR similarity(COALESCE(p.product_title, ''), ${queryParam}) > 0.15
            OR similarity(COALESCE(p.name, ''), ${queryParam}) > 0.15
            OR similarity(COALESCE(p.slug, ''), ${queryParam}) > 0.15
          )
      )
      SELECT id, slug, label, category_name, image, score
      FROM ranked
      ORDER BY score DESC, label ASC
      LIMIT ${limitParam}
    `, pm.values);

    res.status(200).json(rows);
  } catch (error) {
    next(error);
  }
};
