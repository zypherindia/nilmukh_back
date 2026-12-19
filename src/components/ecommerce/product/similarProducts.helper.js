const Database = require('@/service/database');
const {
  ROOT_CATEGORY_JOINS,
  PRODUCT_TYPE_SELECT_SQL,
  ECOMMERCE_ACTIVE_CATEGORY_WHERE,
} = require('@/components/product/category/productCategoryType.helper');
const { applyEcommerceProductPrices } = require('@/components/ecommerce/product/ecommerceProductPrice.helper');

const PRODUCT_TYPE_LABELS = {
  men: 'Men',
  women: 'Women',
  kids: 'Kids',
};

async function getSimilarProductsByCategory(
  db,
  storeId,
  categoryId,
  excludeProductIds = [],
  limit = 10,
) {
  const pm = Database.parameter();
  const excludeIds = [...new Set((excludeProductIds || []).filter(Boolean))];

  let excludeClause = '';
  if (excludeIds.length > 0) {
    excludeClause = ` AND p.id NOT IN (${excludeIds.map((id) => pm.i(id)).join(', ')})`;
  }

  const products = await db.queryAll(`
    WITH products_with_stock AS (
      SELECT
        p.id,
        p.slug,
        p.name,
        p.product_title,
        ${PRODUCT_TYPE_SELECT_SQL},
        p.short_description,
        p.highlights,
        p.seo_title,
        p.seo_description,
        p.priority,
        p.created_at,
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
        COALESCE(SUM(i.stock), 0) AS total_stock
      FROM products p
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id
        AND psd.is_active = true
        AND psd.show_on_web = true
      LEFT JOIN product_categories pc ON pc.id = psd.category_id
      LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
      ${ROOT_CATEGORY_JOINS}
      LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = psd.store_id
      WHERE psd.store_id = ${pm.i(storeId)}
        AND p.is_raw_product = false
        AND p.slug IS NOT NULL
        AND ${ECOMMERCE_ACTIVE_CATEGORY_WHERE}
        AND psd.category_id = ${pm.i(categoryId)}
        ${excludeClause}
      GROUP BY
        p.id, psd.id, pc.id, pc.name, pc.slug, pc.parent_id,
        spc.id, spc.name, spc.slug, spc.parent_id,
        pc_root.id, pc_root.product_type, spc_root.id, spc_root.product_type,
        psd.retailer_price, psd.price
    ),
    products_with_images AS (
      SELECT
        pws.*,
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
          WHERE pi.product_id = pws.id
        ), '[]'::json) AS images
      FROM products_with_stock pws
    )
    SELECT *
    FROM products_with_images
    ORDER BY priority DESC NULLS LAST, product_title ASC NULLS LAST, name ASC
    LIMIT ${pm.i(limit)}
  `, pm.values);

  return applyEcommerceProductPrices(db, storeId, products);
}

/**
 * Similar products for many categories in one query (limit per category).
 * Excludes by product id only.
 */
async function getSimilarProductsByCategories(
  db,
  storeId,
  categoryIds,
  excludeProductIds = [],
  limit = 8,
) {
  const uniqueCategoryIds = [...new Set((categoryIds || []).filter(Boolean))];
  if (uniqueCategoryIds.length === 0) return [];

  const pm = Database.parameter();
  const excludeIds = [...new Set((excludeProductIds || []).filter(Boolean))];
  const excludeClause = excludeIds.length > 0
    ? ` AND NOT (p.id = ANY(${pm.i(excludeIds)}::uuid[]))`
    : '';

  const products = await db.queryAll(`
    WITH ranked AS (
      SELECT
        p.id,
        p.slug,
        p.name,
        p.product_title,
        ${PRODUCT_TYPE_SELECT_SQL},
        p.short_description,
        p.highlights,
        p.seo_title,
        p.seo_description,
        p.priority,
        p.created_at,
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
        ROW_NUMBER() OVER (
          PARTITION BY psd.category_id
          ORDER BY p.priority DESC NULLS LAST, p.product_title ASC NULLS LAST, p.name ASC
        ) AS rn
      FROM products p
      INNER JOIN product_store_details psd
        ON psd.product_id = p.id
        AND psd.is_active = true
        AND psd.show_on_web = true
      LEFT JOIN product_categories pc ON pc.id = psd.category_id
      LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
      ${ROOT_CATEGORY_JOINS}
      WHERE psd.store_id = ${pm.i(storeId)}
        AND p.is_raw_product = false
        AND p.slug IS NOT NULL
        AND psd.category_id = ANY(${pm.i(uniqueCategoryIds)}::uuid[])
        AND ${ECOMMERCE_ACTIVE_CATEGORY_WHERE}
        ${excludeClause}
    )
    SELECT
      ranked.id,
      ranked.slug,
      ranked.name,
      ranked.product_title,
      ranked.product_type,
      ranked.short_description,
      ranked.highlights,
      ranked.seo_title,
      ranked.seo_description,
      ranked.priority,
      ranked.created_at,
      ranked.category_id,
      ranked.sub_category_id,
      ranked.price,
      ranked.category,
      ranked.sub_category,
      COALESCE(img.images, '[]'::json) AS images
    FROM ranked
    LEFT JOIN LATERAL (
      SELECT json_agg(
        json_build_object(
          'id', pi.id,
          'image', pi.image,
          'is_primary', pi.is_primary
        )
        ORDER BY pi.sequence_no ASC, pi.id ASC
      ) AS images
      FROM (
        SELECT pi.id, pi.image, pi.is_primary, pi.sequence_no
        FROM product_images pi
        WHERE pi.product_id = ranked.id
        ORDER BY pi.is_primary DESC NULLS LAST, pi.sequence_no ASC, pi.id ASC
        LIMIT 4
      ) pi
    ) img ON true
    WHERE ranked.rn <= ${pm.i(limit)}
    ORDER BY ranked.category_id, ranked.rn
  `, pm.values);

  return applyEcommerceProductPrices(db, storeId, products);
}

function resolveCategoryLabel(productType, categoryName) {
  if (productType && PRODUCT_TYPE_LABELS[productType]) {
    return PRODUCT_TYPE_LABELS[productType];
  }
  return categoryName || 'Jewellery';
}

module.exports = {
  PRODUCT_TYPE_LABELS,
  getSimilarProductsByCategory,
  getSimilarProductsByCategories,
  resolveCategoryLabel,
};
