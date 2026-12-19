const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');

// List attached products for party

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    search: Joi.string().max(255).allow('').default(''),
    category_id: Schema.uuid().optional(),
    sub_category_id: Schema.uuid().optional(),
    variant: Joi.string().max(255).optional(),
    sort: Joi.string().valid(
      'price_asc',
      'price_desc',
      'sales_boxes_asc',
      'sales_boxes_desc',
      'purchase_boxes_asc',
      'purchase_boxes_desc',
    ).optional(),
    limit: Schema.pagination.limit(),
    offset: Schema.pagination.offset(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { party_id } = req.params;
  const {
    search = '',
    category_id,
    sub_category_id,
    variant,
    sort,
    limit = 30,
    offset = 0,
  } = req.customQuery;
  const pm = Database.parameter();

  const party = await db.queryOne('SELECT id, store_id, type FROM parties WHERE id = $1', [party_id]);
  if (!party) throw new ServerError('NOT_FOUND', 'Party not found');

  checkParty(req, party.store_id, party.type, 'read');

  let whereClause = ` ppp.party_id = ${pm.i(party_id)} `;

  if (search) {
    whereClause += ` AND p.name ILIKE '%' || ${pm.i(search)} || '%' `;
  }

  if (category_id) {
    whereClause += ` AND p.category_id = ${pm.i(category_id)} `;
  }

  if (sub_category_id) {
    whereClause += ` AND p.sub_category_id = ${pm.i(sub_category_id)} `;
  }

  if (variant) whereClause += ` AND COALESCE(p.variant, p.meta->>'variant') = ${pm.i(variant)} `;

  const totalSalesBoxesSql = `(
        SELECT COALESCE(SUM(
          CASE WHEN t.type IN ('sale', 'stock_send') THEN COALESCE(ti.box, 0) ELSE -COALESCE(ti.box, 0) END
        ), 0)
        FROM transactions t
        JOIN transaction_items ti ON t.id = ti.transaction_id
        WHERE t.party_id = ppp.party_id
          AND ti.product_id = p.id
          AND t.type IN ('sale', 'sale_return', 'stock_send', 'stock_receive')
          AND t.is_deleted = FALSE
      )`;

  const totalPurchaseBoxesSql = `(
        SELECT COALESCE(SUM(
          CASE WHEN t.type = 'purchase' THEN COALESCE(ti.box, 0) ELSE -COALESCE(ti.box, 0) END
        ), 0)
        FROM transactions t
        JOIN transaction_items ti ON t.id = ti.transaction_id
        WHERE t.party_id = ppp.party_id
          AND ti.product_id = p.id
          AND t.type IN ('purchase', 'purchase_return')
          AND t.is_deleted = FALSE
      )`;

  let orderClause = 'p.name ASC';
  if (sort === 'price_asc') orderClause = 'ppp.price ASC, p.name ASC';
  else if (sort === 'price_desc') orderClause = 'ppp.price DESC, p.name ASC';
  else if (sort === 'sales_boxes_asc') orderClause = `${totalSalesBoxesSql} ASC, p.name ASC`;
  else if (sort === 'sales_boxes_desc') orderClause = `${totalSalesBoxesSql} DESC, p.name ASC`;
  else if (sort === 'purchase_boxes_asc') orderClause = `${totalPurchaseBoxesSql} ASC, p.name ASC`;
  else if (sort === 'purchase_boxes_desc') orderClause = `${totalPurchaseBoxesSql} DESC, p.name ASC`;

  const attachedProducts = await db.queryAll(`
    SELECT
      ppp.id,
      ppp.party_id,
      ppp.product_id,
      ppp.price,
      ppp.meta,
      ppp.created_at,
      ppp.updated_at,
      p.name AS product_name,
      p.qty,
      p.category_id,
      pc.name AS category_name,
      p.sub_category_id,
      spc.name AS sub_category_name,
      (
        SELECT id FROM parties 
        WHERE store_id = ${pm.i(party.store_id)} AND type = 'supplier' AND TRIM(code) = (p.meta->>'supplier_code')
        LIMIT 1
      ) AS product_supplier_id,
      (
        SELECT name FROM parties 
        WHERE store_id = ${pm.i(party.store_id)} AND type = 'supplier' AND TRIM(code) = (p.meta->>'supplier_code')
        LIMIT 1
      ) AS product_supplier_name,
      (
        SELECT pi.image
        FROM product_images pi
        WHERE pi.product_id = p.id
        ORDER BY pi.is_primary DESC, pi.id ASC
        LIMIT 1
      ) AS product_image,
      COALESCE(i.stock, 0) AS stock,
      COALESCE(i.stock_boxes, 0) AS stock_boxes,
      (
        SELECT COALESCE(SUM(
          CASE WHEN t.type IN ('sale', 'stock_send') THEN ti.total_quantity ELSE -ti.total_quantity END
        ), 0)
        FROM transactions t
        JOIN transaction_items ti ON t.id = ti.transaction_id
        WHERE t.party_id = ppp.party_id 
          AND ti.product_id = p.id 
          AND t.type IN ('sale', 'sale_return', 'stock_send', 'stock_receive')
          AND t.is_deleted = FALSE
      ) AS total_sales_qty,
      ${totalSalesBoxesSql} AS total_sales_boxes,
      (
        SELECT COALESCE(SUM(
          CASE WHEN t.type = 'purchase' THEN ti.total_quantity ELSE -ti.total_quantity END
        ), 0)
        FROM transactions t
        JOIN transaction_items ti ON t.id = ti.transaction_id
        WHERE t.party_id = ppp.party_id 
          AND ti.product_id = p.id 
          AND t.type IN ('purchase', 'purchase_return')
          AND t.is_deleted = FALSE
      ) AS total_purchase_qty,
      ${totalPurchaseBoxesSql} AS total_purchase_boxes
    FROM product_party_price ppp
    JOIN products p ON p.id = ppp.product_id
    LEFT JOIN product_categories pc ON p.category_id = pc.id
    LEFT JOIN product_categories spc ON p.sub_category_id = spc.id
    LEFT JOIN inventories i ON i.product_id = p.id AND i.store_id = ${pm.i(party.store_id)}
    WHERE ${whereClause}
    ORDER BY ${orderClause}
    LIMIT ${pm.i(limit)} OFFSET ${pm.i(offset)}
  `, pm.values);

  res.status(200).json(attachedProducts);
};
