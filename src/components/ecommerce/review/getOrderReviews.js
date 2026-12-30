const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const {
  canReviewOrderStatus,
  loadOrderForReview,
  loadReviewMediaMap,
  mapReviewRow,
} = require('./review.helper');

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  try {
    const { order_id } = req.params;
    const { party_id } = req.customer;
    const order = await loadOrderForReview(db, order_id, party_id);

    const rows = await db.queryAll(
      `
        SELECT
          r.id,
          r.order_id,
          r.product_id,
          r.order_item_id,
          r.rating,
          r.title,
          r.comment,
          r.created_at,
          r.updated_at,
          p.name AS customer_name
        FROM reviews r
        LEFT JOIN parties p ON p.id = r.party_id
        WHERE r.order_id = $1
          AND r.party_id = $2
        ORDER BY r.created_at ASC
      `,
      [order_id, party_id],
    );

    const mediaMap = await loadReviewMediaMap(db, rows.map((row) => row.id));
    const mapped = rows.map((row) => mapReviewRow({
      ...row,
      media: mediaMap.get(row.id) || [],
    }));

    const orderReview = mapped.find((item) => !item.product_id) || null;
    const productReviews = mapped.filter((item) => item.product_id);

    const productRows = await db.queryAll(
      `
        SELECT DISTINCT ON (oi.product_id)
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
          ) AS product_image
        FROM order_items oi
        LEFT JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = $1
        ORDER BY oi.product_id, oi.created_at ASC
      `,
      [order_id],
    );

    return res.status(200).json({
      can_review: canReviewOrderStatus(order.status),
      has_review: mapped.length > 0,
      order_review: orderReview,
      product_reviews: productReviews,
      products: productRows.map((row) => ({
        id: row.id,
        product_id: row.product_id,
        product_name: row.product_name,
        product_slug: row.product_slug || null,
        product_image: row.product_image || null,
      })),
    });
  } catch (error) {
    next(error);
  }
};
