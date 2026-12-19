const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');

const PRODUCT_SORT = {
  product_name: 'p.name',
  total_quantity: 'total_quantity',
  total_purchase_price: 'total_purchase_price',
  total_sale_price: 'total_sale_price',
  profit: 'profit',
};

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    from: Joi.date().iso().optional(),
    to: Joi.date().iso().optional(),
    category_id: Schema.uuid().optional(),
    sub_category_id: Schema.uuid().optional(),
    sort_by: Joi.string()
      .valid(...Object.keys(PRODUCT_SORT))
      .default('profit'),
    sort_order: Joi.string().valid('asc', 'desc').default('desc'),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;
  const { from, to, category_id, sub_category_id, sort_by, sort_order } = req.customQuery;

  const db = await Database.getConnection();

  try {
    const party = await db.queryOne(
      'SELECT store_id, type FROM parties WHERE id = $1',
      [party_id],
    );
    if (!party) throw new ServerError('NOT_FOUND', 'Party not found');

    checkParty(req, party.store_id, party.type, 'analytics');

    const isStoreParty = party.type === 'store';
    // Store party: stock_send = sale (outbound). stock_receive = purchase — excluded from profit.
    const outboundType = isStoreParty ? 'stock_send' : 'sale';
    const txnTypes = isStoreParty
      ? "('stock_send')"
      : "('sale', 'sale_return')";

    const pm = Database.parameter();
    pm.i(party_id);

    let whereClause = `
      WHERE t.party_id = $1
        AND t.type IN ${txnTypes}
        AND t.is_deleted = FALSE
    `;

    if (from) whereClause += ` AND t.date >= ${pm.i(from.toISOString())}`;
    if (to) whereClause += ` AND t.date <= ${pm.i(to.toISOString())}`;
    if (category_id) whereClause += ` AND p.category_id = ${pm.i(category_id)}`;
    if (sub_category_id) whereClause += ` AND p.sub_category_id = ${pm.i(sub_category_id)}`;

    const sortCol = PRODUCT_SORT[sort_by] || PRODUCT_SORT.profit;
    const sortDir = sort_order === 'asc' ? 'ASC' : 'DESC';

    const productOverview = await db.queryAll(
      `
        SELECT
          p.id AS product_id,
          p.name AS product_name,
          (
            SELECT pi.image
            FROM product_images pi
            WHERE pi.product_id = p.id
            ORDER BY pi.is_primary DESC, pi.id ASC
            LIMIT 1
          ) AS product_image,
          SUM(CASE WHEN t.type = '${outboundType}' THEN COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity ELSE -COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0) * ti.total_quantity END) AS total_purchase_price,
          SUM(CASE WHEN t.type = '${outboundType}' THEN ti.rate * ti.total_quantity ELSE -ti.rate * ti.total_quantity END) AS total_sale_price,
          SUM(CASE WHEN t.type = '${outboundType}' THEN (ti.rate - COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0)) * ti.total_quantity ELSE -(ti.rate - COALESCE(ti.purchase_fifo_rate, psd.purchase_price, 0)) * ti.total_quantity END) AS profit,
          SUM(CASE WHEN t.type = '${outboundType}' THEN ti.total_quantity ELSE -ti.total_quantity END) AS total_quantity,
          SUM(CASE WHEN t.type = '${outboundType}' THEN ti.box ELSE -ti.box END) AS total_boxes
        FROM transactions t
        JOIN transaction_items ti ON t.id = ti.transaction_id
        JOIN products p ON p.id = ti.product_id
        LEFT JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = t.store_id AND psd.is_active = true
        ${whereClause}
        GROUP BY p.id, p.name
        ORDER BY ${sortCol} ${sortDir}, p.name ASC
      `,
      pm.values,
    );

    res.status(200).json(productOverview);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
