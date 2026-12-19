const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  ECOMMERCE_ACTIVE_CATEGORY_WHERE,
} = require('@/components/product/category/productCategoryType.helper');
const { getSimilarProductsByCategory } = require('./similarProducts.helper');

exports.validationSchema = {
  params: Joi.object({
    slug: Joi.string().max(255).required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
    limit: Joi.number().integer().min(1).max(20).default(10),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { slug } = req.params;
  const { store_id, limit = 10 } = req.customQuery;
  const productSlug = String(slug || '').trim();

  try {
    const source = await db.queryOne(`
      SELECT p.id, psd.category_id
      FROM products p
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id
        AND psd.store_id = $1
        AND psd.is_active = true
        AND psd.show_on_web = true
      LEFT JOIN product_categories pc ON pc.id = psd.category_id
      LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
      WHERE p.slug = $2
        AND p.is_raw_product = false
        AND ${ECOMMERCE_ACTIVE_CATEGORY_WHERE}
    `, [store_id, productSlug]);

    if (!source?.category_id) {
      throw new ServerError('NOT_FOUND', 'Product not found');
    }

    const pricedProducts = await getSimilarProductsByCategory(
      db,
      store_id,
      source.category_id,
      [source.id],
      limit,
    );

    res.status(200).json(pricedProducts);
  } catch (error) {
    next(error);
  }
};
