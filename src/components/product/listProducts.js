const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { unitSelectSql } = require('./productUnit.helper');
const {
  ROOT_CATEGORY_JOINS,
  PRODUCT_TYPE_SELECT_SQL,
} = require('./category/productCategoryType.helper');

// List Products

exports.validationSchema = {
  query: Joi.object({
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
    search: Joi.string().max(255).allow('').default(''),
    category_id: Schema.uuid().allow(null),
    sub_category_id: Schema.uuid().allow(null),
    variant: Joi.string().allow('').optional(),
    is_raw_product: Joi.boolean(),
    sort_orders: Joi.array().items(Joi.object({
      field: Joi.string().valid('name', 'price').required(),
      order: Joi.string().valid('asc', 'desc').required(),
    })).unique((a, b) => a.field === b.field).default([{ field: 'name', order: 'asc' }]),
    store_id: Schema.uuid().required(),
    in_stock: Joi.boolean().optional(),
    price: Joi.string().allow('').optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { offset = 0, limit = 30, search = '', category_id, sub_category_id, variant, is_raw_product, sort_orders, store_id, in_stock, price } = req.customQuery;
  req.user.permissionCheck(store_id, 'product.read');
  const pm = Database.parameter();

  let whereClause = ' TRUE ';
  const orderBy = '';

  whereClause += ` AND psd.store_id = ${pm.i(store_id)} AND psd.is_active = true `;

  if (is_raw_product !== undefined) whereClause += ` AND p.is_raw_product = ${pm.i(is_raw_product)} `;

  if (category_id) whereClause += ` AND p.category_id = ${pm.i(category_id)} `;

  if (sub_category_id) whereClause += ` AND p.sub_category_id = ${pm.i(sub_category_id)} `;

  if (variant) whereClause += ` AND COALESCE(p.variant, p.meta->>'variant') = ${pm.i(variant)} `;

  if (search) whereClause += ` AND p.name ILIKE '%' || ${pm.i(search)} || '%' `;

  if (price) {
    whereClause += ` AND CAST(COALESCE(psd.wholes_saller_price, psd.price, 0) AS text) ILIKE '%' || ${pm.i(price)} || '%' `;
  }

  let inventoriesJoin = 'LEFT JOIN inventories i ON p.id = i.product_id';
  if (store_id) {
    inventoriesJoin += ` AND i.store_id = ${pm.i(store_id)} `;
  }

  let stockFilterClause = '';
  if (in_stock !== undefined) {
    if (in_stock) {
      stockFilterClause = 'AND total_stock >=0';
    } else {
      stockFilterClause = 'AND total_stock <= 0';
    }
  }

  const products = await db.queryAll(`
    with products_with_total_stock as (
      SELECT
        p.id,
        p.name,
        p.description,
        p.product_title,
        ${PRODUCT_TYPE_SELECT_SQL},
        p.short_description,
        p.long_description,
        p.slug,
        p.highlights,
        p.seo_title,
        p.seo_description,
        p.meta,
        p.created_at,
        p.updated_at,
        p.category_id,
        p.is_raw_product,
        p.priority,
        p.sub_category_id,
        p.qty,
        psd.store_id,
        psd.purchase_price,
        psd.purchase_fifo_rate,
        COALESCE(psd.currency_rate, 1) AS currency_rate,
        psd.price,
        psd.wholes_saller_price,
        psd.retailer_price,
        psd.resailer_price,
        psd.show_on_web,
        json_build_object(
          'id', pc.id,
          'name', pc.name
        ) AS category,
        json_build_object(
          'id', spc.id,
          'name', spc.name
        ) AS sub_category,
        (${unitSelectSql}) AS unit,
        COALESCE(SUM(i.stock), 0) AS total_stock,
        COALESCE(SUM(i.stock_boxes), 0) AS total_boxes,
        COALESCE(SUM(i.booked), 0) AS total_booked
      FROM products p
      INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = ${pm.i(store_id)} AND psd.is_active = true
      LEFT JOIN product_categories pc ON p.category_id = pc.id
      LEFT JOIN product_categories spc ON p.sub_category_id = spc.id
      ${ROOT_CATEGORY_JOINS}
      LEFT JOIN product_units pu ON pu.id = p.unit_id
      ${inventoriesJoin}
      WHERE ${whereClause}
      GROUP BY p.id, psd.id, pc.id, pc.name, pc.parent_id, spc.id, spc.name, spc.parent_id,
        pc_root.id, pc_root.product_type, spc_root.id, spc_root.product_type,
        pu.id, pu.name, pu.qty, pu.description
    ),

    products_with_images as (
      SELECT
        pwts.*,
        COALESCE((
          SELECT array_agg(json_build_object(
            'id', pi.id,
            'image', pi.image
          ) ORDER BY pi.id)
          FROM product_images pi
          WHERE pi.product_id = pwts.id
        ), '{}') AS images
      FROM products_with_total_stock pwts
    )

    SELECT
      pwi.*
    FROM products_with_images pwi
    WHERE pwi.images IS NOT NULL ${stockFilterClause}
    ORDER BY pwi.name ASC
    OFFSET ${pm.i(offset)} LIMIT ${pm.i(limit)}
      `, pm.values);

  res.status(200).json(products);

};
