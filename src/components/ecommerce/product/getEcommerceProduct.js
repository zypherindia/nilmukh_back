const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  ROOT_CATEGORY_JOINS,
  PRODUCT_TYPE_SELECT_SQL,
  ECOMMERCE_ACTIVE_CATEGORY_WHERE,
} = require('@/components/product/category/productCategoryType.helper');
const { applyEcommerceProductPrice } = require('@/components/ecommerce/product/ecommerceProductPrice.helper');

exports.validationSchema = {
  params: Joi.object({
    slug: Joi.string().max(255).required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { slug } = req.params;
  const { store_id } = req.customQuery;
  const productSlug = String(slug || '').trim();

  try {
    const product = await db.queryOne(`
      SELECT
        p.id,
        p.slug,
        p.name,
        p.product_title,
        ${PRODUCT_TYPE_SELECT_SQL},
        p.short_description,
        p.long_description,
        p.highlights,
        p.seo_title,
        p.seo_description,
        psd.category_id,
        p.sub_category_id,
        COALESCE(psd.retailer_price, psd.price, 0) AS price,
        json_build_object(
          'id', pc.id,
          'name', pc.name,
          'slug', pc.slug
        ) AS category,
        json_build_object(
          'id', spc.id,
          'name', spc.name,
          'slug', spc.slug
        ) AS sub_category,
        COALESCE((
          SELECT json_agg(
            json_build_object(
              'id', pi.id,
              'image', pi.image,
              'is_primary', pi.is_primary
            )
            ORDER BY pi.sequence_no ASC, pi.id ASC
          )
          FROM product_images pi
          WHERE pi.product_id = p.id
        ), '[]'::json) AS images,
        COALESCE((
          SELECT json_agg(
            json_build_object(
              'label', spec.elem->>'specification_name',
              'value', spec.elem->>'specification_value'
            )
            ORDER BY spec.ordinality
          )
          FROM jsonb_array_elements(COALESCE(p.specifications, '[]'::jsonb))
            WITH ORDINALITY AS spec(elem, ordinality)
        ), '[]'::json) AS specifications,
        COALESCE((
          SELECT SUM(i.stock)
          FROM inventories i
          WHERE i.product_id = p.id
            AND i.store_id = $1
        ), 0) AS total_stock,
        COALESCE((
          SELECT ROUND(AVG(r.rating)::numeric, 1)
          FROM reviews r
          WHERE r.product_id = p.id
        ), 0) AS rating,
        COALESCE((
          SELECT COUNT(*)::int
          FROM reviews r
          WHERE r.product_id = p.id
        ), 0) AS review_count
      FROM products p
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id
        AND psd.store_id = $1
        AND psd.is_active = true
        AND psd.show_on_web = true
      LEFT JOIN product_categories pc ON pc.id = psd.category_id
      LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
      ${ROOT_CATEGORY_JOINS}
      WHERE psd.store_id = $1
        AND p.is_raw_product = false
        AND p.slug = $2
        AND ${ECOMMERCE_ACTIVE_CATEGORY_WHERE}
    `, [store_id, productSlug]);

    if (!product) throw new ServerError('NOT_FOUND', 'Product not found');

    const pricedProduct = await applyEcommerceProductPrice(db, store_id, product);

    res.status(200).json(pricedProduct);
  } catch (error) {
    next(error);
  }
};
