const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const {
  ROOT_CATEGORY_JOINS,
  buildProductTypeFilterClause,
  buildCategoryTypeFilterClause,
  ECOMMERCE_ACTIVE_CATEGORY_WHERE,
} = require('@/components/product/category/productCategoryType.helper');
const { applyEcommerceProductPrices } = require('@/components/ecommerce/product/ecommerceProductPrice.helper');

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
    search: Joi.string().max(255).allow('').default(''),
    category_id: Schema.uuid().allow(null).optional(),
    sub_category_id: Schema.uuid().allow(null).optional(),
    collection_id: Schema.uuid().allow(null).optional(),
    category_slug: Joi.string().max(255).allow('').optional(),
    sub_category_slug: Joi.string().max(255).allow('').optional(),
    product_type: Joi.string().valid('men', 'women', 'kids').optional(),
    category_type_id: Schema.uuid().optional(),
    in_stock: Joi.boolean().optional().default(true),
    min_price: Joi.number().min(0).optional(),
    max_price: Joi.number().min(0).optional(),
    new_arrival_days: Joi.number().integer().min(1).max(365).optional(),
    sort_by: Joi.string()
      .valid('priority', 'created_at', 'best_seller', 'random', 'price_asc', 'price_desc')
      .default('random'),
    shuffle_seed: Joi.string().max(64).allow('').optional(),
  }),
};

/**
 * ProductCard list payload only (no duplicate / unused fields):
 * id, slug, name, price, inventory_options, images
 */
function toEcommerceListItem(product) {
  const options = Array.isArray(product.inventory_options)
    ? product.inventory_options
    : [];

  const images = Array.isArray(product.images)
    ? product.images
        .map((img) => (typeof img === 'string' ? img : img?.image))
        .filter((img) => Boolean(img && String(img).trim()))
    : [];

  const name = String(product.product_title || product.name || '')
    .trim() || String(product.slug || 'Product');

  return {
    id: product.id,
    slug: product.slug,
    name,
    price: Number(product.price) || 0,
    inventory_options: options.map((row) => ({
      qty_per_box: Number(row.qty_per_box) || 1,
      box_count: Number(row.box_count) || 0,
      unit_price: Number(row.unit_price) || 0,
      price: Number(row.price) || 0,
    })),
    images,
  };
}

exports.controller = async (req, res, next, db) => {
  const {
    store_id,
    offset = 0,
    limit = 30,
    search = '',
    category_id,
    sub_category_id,
    collection_id,
    category_slug,
    sub_category_slug,
    product_type,
    category_type_id,
    in_stock,
    min_price,
    max_price,
    new_arrival_days,
    sort_by = 'random',
    shuffle_seed,
  } = req.customQuery;

  try {
    const pm = Database.parameter();
    const needsTypeJoin = Boolean(category_type_id || product_type);

    let whereClause = `
      psd.store_id = ${pm.i(store_id)}
      AND psd.is_active = true
      AND psd.show_on_web = true
      AND p.is_raw_product = false
      AND p.slug IS NOT NULL
      AND ${ECOMMERCE_ACTIVE_CATEGORY_WHERE}
    `;

    if (category_id) {
      whereClause += ` AND psd.category_id = ${pm.i(category_id)}`;
    } else if (collection_id) {
      const collectionParam = pm.i(collection_id);
      whereClause += ` AND (
        psd.category_id IN (
          SELECT m.category_id
          FROM collection_category_mapping m
          WHERE m.collection_id = ${collectionParam}
        )
        OR p.sub_category_id IN (
          SELECT m.category_id
          FROM collection_category_mapping m
          WHERE m.collection_id = ${collectionParam}
        )
      )`;
    }

    if (sub_category_id) {
      whereClause += ` AND p.sub_category_id = ${pm.i(sub_category_id)}`;
    }

    if (category_slug) {
      whereClause += ` AND pc.slug = ${pm.i(String(category_slug).trim())}`;
    }

    if (sub_category_slug) {
      whereClause += ` AND spc.slug = ${pm.i(String(sub_category_slug).trim())}`;
    }

    if (category_type_id) {
      whereClause += buildCategoryTypeFilterClause(pm, category_type_id);
    } else if (product_type) {
      whereClause += buildProductTypeFilterClause(pm, product_type);
    }

    if (search) {
      whereClause += ` AND (
        p.product_title ILIKE '%' || ${pm.i(search)} || '%'
        OR p.name ILIKE '%' || ${pm.i(search)} || '%'
        OR p.slug ILIKE '%' || ${pm.i(search)} || '%'
      )`;
    }

    if (new_arrival_days) {
      whereClause += ` AND p.created_at >= NOW() - make_interval(days => ${pm.i(Number(new_arrival_days))})`;
    }

    const hasMinPrice = min_price != null && min_price !== '';
    const hasMaxPrice = max_price != null && max_price !== '';
    const sortByPrice = sort_by === 'price_asc' || sort_by === 'price_desc';
    const needsListPrice = hasMinPrice || hasMaxPrice || sortByPrice;

    const stockAndPriceFilterParts = [
      in_stock === false ? 'total_stock <= 0' : 'total_stock > 0',
    ];
    if (hasMinPrice) {
      stockAndPriceFilterParts.push(`list_price >= ${pm.i(Number(min_price))}`);
    }
    if (hasMaxPrice) {
      stockAndPriceFilterParts.push(`list_price <= ${pm.i(Number(max_price))}`);
    }
    const stockFilterClause = `WHERE ${stockAndPriceFilterParts.join(' AND ')}`;

    const defaultBoxQtyCte = needsListPrice ? `
      product_default_box_qty AS (
        SELECT product_id, MIN(qty_per_box)::int AS qty_per_box
        FROM (
          SELECT product_id, qty_per_box::int AS qty_per_box, SUM(boxes_change)::numeric AS box_count
          FROM (
            SELECT
              product_id,
              qty_per_box,
              CASE
                WHEN type = 'in' THEN boxes
                WHEN type = 'out' THEN -boxes
                ELSE 0
              END AS boxes_change
            FROM inventory_transactions
            WHERE store_id = ${pm.i(store_id)}
              AND qty_per_box > 0
              AND boxes > 0

            UNION ALL

            SELECT
              ti.product_id,
              ti.box_quantity::int,
              CASE
                WHEN t.type IN ('purchase', 'sale_return', 'stock_receive') THEN ti.box::int
                WHEN t.type IN ('sale', 'purchase_return', 'stock_send') THEN -ti.box::int
                ELSE 0
              END
            FROM transaction_items ti
            INNER JOIN transactions t ON t.id = ti.transaction_id
            WHERE t.store_id = ${pm.i(store_id)}
              AND ti.box_quantity > 0
              AND ti.box > 0
              AND t.is_deleted = FALSE
              AND t.type IN (
                'purchase', 'sale', 'purchase_return', 'sale_return',
                'stock_receive', 'stock_send'
              )
          ) all_boxes
          GROUP BY product_id, qty_per_box
          HAVING SUM(boxes_change) > 0
        ) stocked_boxes
        GROUP BY product_id
      ),
    ` : '';

    const defaultBoxQtyJoin = needsListPrice
      ? 'LEFT JOIN product_default_box_qty dbq ON dbq.product_id = p.id'
      : '';

    const listPriceSelect = needsListPrice
      ? `COALESCE(psd.retailer_price, psd.price, 0)
            * COALESCE(dbq.qty_per_box, 1) AS list_price,`
      : '';

    const listPriceGroupBy = needsListPrice ? 'dbq.qty_per_box,' : '';

    const productSalesCte = sort_by === 'best_seller' ? `
      product_sales AS (
        SELECT
          product_id,
          COALESCE(SUM(net_qty), 0)::numeric AS net_quantity_sold
        FROM (
          SELECT
            ti.product_id,
            CASE
              WHEN t.type = 'sale' THEN COALESCE(ti.total_quantity, 0)
              WHEN t.type = 'sale_return' THEN -COALESCE(ti.total_quantity, 0)
              ELSE 0
            END AS net_qty
          FROM transaction_items ti
          INNER JOIN transactions t ON t.id = ti.transaction_id
          WHERE t.store_id = ${pm.i(store_id)}

          UNION ALL

          SELECT
            oi.product_id,
            COALESCE(oi.total_quantity, 0) AS net_qty
          FROM order_items oi
          INNER JOIN orders o ON o.id = oi.order_id
          WHERE o.store_id = ${pm.i(store_id)}
            AND o.type = 'sale'
            AND o.status NOT IN ('reject', 'cancelled')
        ) sales
        GROUP BY product_id
      ),
    ` : '';

    const salesJoinClause = sort_by === 'best_seller'
      ? 'LEFT JOIN product_sales ps ON ps.product_id = p.id'
      : '';

    const salesSelectClause = sort_by === 'best_seller'
      ? 'COALESCE(ps.net_quantity_sold, 0) AS net_quantity_sold,'
      : '';

    const salesGroupByClause = sort_by === 'best_seller'
      ? 'ps.net_quantity_sold,'
      : '';

    const orderByClause = sort_by === 'price_asc'
      ? 'pws.list_price ASC NULLS LAST, pws.product_title ASC NULLS LAST, pws.name ASC'
      : sort_by === 'price_desc'
        ? 'pws.list_price DESC NULLS LAST, pws.product_title ASC NULLS LAST, pws.name ASC'
        : sort_by === 'created_at'
          ? 'pws.created_at DESC NULLS LAST'
          : sort_by === 'best_seller'
            ? 'pws.net_quantity_sold DESC NULLS LAST, pws.priority DESC NULLS LAST, pws.product_title ASC NULLS LAST, pws.name ASC'
            : sort_by === 'priority'
              ? 'pws.priority DESC NULLS LAST, pws.product_title ASC NULLS LAST, pws.name ASC'
              : shuffle_seed
                ? `md5(pws.id::text || ${pm.i(String(shuffle_seed))})`
                : 'RANDOM()';

    const rootJoins = needsTypeJoin ? ROOT_CATEGORY_JOINS : '';
    const typeGroupBy = needsTypeJoin
      ? 'pc_root.id, pc_root.product_type, spc_root.id, spc_root.product_type,'
      : '';

    const products = await db.queryAll(`
      WITH ${productSalesCte}${defaultBoxQtyCte}products_with_stock AS (
        SELECT
          p.id,
          p.slug,
          p.name,
          p.product_title,
          p.priority,
          p.created_at,
          ${salesSelectClause}
          COALESCE(psd.retailer_price, psd.price, 0) AS price,
          ${listPriceSelect}
          COALESCE(SUM(i.stock), 0) AS total_stock
        FROM products p
        INNER JOIN product_store_details psd
          ON psd.product_id = p.id
          AND psd.is_active = true
        LEFT JOIN product_categories pc ON pc.id = psd.category_id
        LEFT JOIN product_categories spc ON spc.id = p.sub_category_id
        ${rootJoins}
        ${salesJoinClause}
        ${defaultBoxQtyJoin}
        LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = psd.store_id
        WHERE ${whereClause}
        GROUP BY
          p.id, psd.id, pc.id, pc.parent_id,
          spc.id, spc.parent_id,
          ${typeGroupBy}
          ${salesGroupByClause}
          ${listPriceGroupBy}
          psd.retailer_price, psd.price
      )
      SELECT
        pws.id,
        pws.slug,
        pws.name,
        pws.product_title,
        pws.price,
        COALESCE(img.images, '[]'::json) AS images
      FROM products_with_stock pws
      LEFT JOIN LATERAL (
        SELECT json_agg(pi.image ORDER BY pi.sequence_no ASC, pi.id ASC) AS images
        FROM (
          SELECT pi.id, pi.image, pi.sequence_no
          FROM product_images pi
          WHERE pi.product_id = pws.id
          ORDER BY pi.is_primary DESC NULLS LAST, pi.sequence_no ASC, pi.id ASC
          LIMIT 4
        ) pi
      ) img ON true
      ${stockFilterClause}
      ORDER BY ${orderByClause}
      OFFSET ${pm.i(offset)}
      LIMIT ${pm.i(limit)}
    `, pm.values);

    const pricedProducts = await applyEcommerceProductPrices(db, store_id, products);
    res.status(200).json(pricedProducts.map(toEcommerceListItem));
  } catch (error) {
    next(error);
  }
};
