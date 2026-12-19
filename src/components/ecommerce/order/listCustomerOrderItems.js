const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { mapOrderItems } = require('@/components/ecommerce/order/mapCustomerOrder');

const DEFAULT_LIMIT = 10;

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    offset: Schema.pagination.offset(),
    limit: Joi.number().integer().min(1).max(100).default(DEFAULT_LIMIT),
  }),
};

exports.controller = async (req, res, next, db) => {
  try {
    const { order_id } = req.params;
    const { party_id } = req.customer;
    const { offset = 0, limit = DEFAULT_LIMIT } = req.customQuery;

    const order = await db.queryOne(
      `
        SELECT o.id, o.store_id
        FROM orders o
        WHERE o.id = $1
          AND o.party_id = $2
          AND o."from" = 'ecommerce'
      `,
      [order_id, party_id],
    );

    if (!order) {
      throw new ServerError('NOT_FOUND', 'Order not found');
    }

    const rows = await db.queryAll(
      `
        SELECT
          oi.id,
          oi.product_id,
          COALESCE(NULLIF(TRIM(p.product_title), ''), p.name, 'Product') AS product_name,
          NULLIF(TRIM(p.slug), '') AS product_slug,
          (
            SELECT pi.image
            FROM product_images pi
            WHERE pi.product_id = oi.product_id
            ORDER BY pi.sequence_no ASC, pi.id ASC
            LIMIT 1
          ) AS product_image,
          COALESCE(oi.total_quantity, 0) AS quantity,
          COALESCE(oi.box, 0) AS box,
          COALESCE(oi.box_quantity, 0) AS box_quantity,
          COALESCE(oi.rate, 0) AS rate,
          COALESCE(oi.total, 0) AS total,
          COALESCE(psd.show_on_web, false) AS web_visible
        FROM order_items oi
        LEFT JOIN products p ON p.id = oi.product_id
        LEFT JOIN product_store_details psd
          ON psd.product_id = oi.product_id
          AND psd.store_id = $4
          AND psd.is_active = true
        WHERE oi.order_id = $1
        ORDER BY oi.created_at ASC
        LIMIT $2 OFFSET $3
      `,
      [order_id, limit, offset, order.store_id],
    );

    return res.status(200).json({
      items: mapOrderItems(rows),
    });
  } catch (error) {
    next(error);
  }
};
