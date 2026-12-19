const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const {
  ECOMMERCE_ACTIVE_CATEGORY_WHERE,
  PRODUCT_TYPE_SELECT_SQL,
  ROOT_CATEGORY_JOINS,
} = require('@/components/product/category/productCategoryType.helper');
const {
  getSimilarProductsByCategories,
} = require('./similarProducts.helper');

exports.validationSchema = {
  body: Joi.object({
    product_ids: Joi.array()
      .items(Schema.uuid())
      .min(1)
      .required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
    limit: Joi.number().integer().min(1).max(10).default(8),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { product_ids: productIds = [] } = req.body;
  const { store_id: storeId, limit = 8 } = req.customQuery;

  try {
    const excludeProductIds = [...new Set(productIds.filter(Boolean))];

    if (excludeProductIds.length === 0) {
      return res.status(200).json({ groups: [] });
    }

    const sources = await db.queryAll(`
      SELECT DISTINCT ON (psd.category_id)
        p.id,
        psd.category_id,
        ${PRODUCT_TYPE_SELECT_SQL},
        pc.name AS category_name
      FROM products p
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id
        AND psd.store_id = $1
        AND psd.is_active = true
        AND psd.show_on_web = true
      LEFT JOIN product_categories pc ON pc.id = psd.category_id
      LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
      ${ROOT_CATEGORY_JOINS}
      WHERE p.id = ANY($2::uuid[])
        AND p.is_raw_product = false
        AND psd.category_id IS NOT NULL
        AND ${ECOMMERCE_ACTIVE_CATEGORY_WHERE}
      ORDER BY psd.category_id, p.priority DESC NULLS LAST, p.name ASC
    `, [storeId, excludeProductIds]);

    if (sources.length === 0) {
      return res.status(200).json({ groups: [] });
    }

    const categoryIds = sources.map((row) => row.category_id);
    const products = await getSimilarProductsByCategories(
      db,
      storeId,
      categoryIds,
      excludeProductIds,
      limit,
    );

    const byCategory = new Map();
    for (const product of products) {
      const key = product.category_id;
      if (!byCategory.has(key)) byCategory.set(key, []);
      byCategory.get(key).push(product);
    }

    const typeOrder = { men: 0, women: 1, kids: 2 };
    const groups = sources
      .map((source) => {
        const categoryProducts = byCategory.get(source.category_id) || [];
        if (categoryProducts.length === 0) return null;
        return {
          category_id: source.category_id,
          category_name: source.category_name,
          category_label: source.category_name || 'Jewellery',
          product_type: source.product_type,
          products: categoryProducts,
        };
      })
      .filter(Boolean)
      .sort(
        (a, b) =>
          (typeOrder[a.product_type] ?? 99) - (typeOrder[b.product_type] ?? 99) ||
          String(a.category_name || '').localeCompare(String(b.category_name || '')),
      );

    return res.status(200).json({ groups });
  } catch (error) {
    next(error);
  }
};
