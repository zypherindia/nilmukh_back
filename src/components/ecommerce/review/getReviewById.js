const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { loadReviewMediaMap, mapReviewRow } = require('./review.helper');

exports.validationSchema = {
  params: Joi.object({
    review_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  try {
    const { review_id } = req.params;
    const { store_id } = req.customQuery;

    const row = await db.queryOne(
      `
        SELECT
          r.id,
          r.order_id,
          r.product_id,
          r.order_item_id,
          r.rating,
          r.title,
          r.comment,
          r.is_approved,
          r.created_at,
          r.updated_at,
          o.order_number,
          pt.name AS customer_name,
          COALESCE(NULLIF(TRIM(p.product_title), ''), p.name) AS product_name,
          NULLIF(TRIM(p.slug), '') AS product_slug
        FROM reviews r
        LEFT JOIN orders o ON o.id = r.order_id
        LEFT JOIN parties pt ON pt.id = r.party_id
        LEFT JOIN products p ON p.id = r.product_id
        WHERE r.id = $1
          AND r.store_id = $2
          AND r.is_deleted = false
        LIMIT 1
      `,
      [review_id, store_id],
    );

    if (!row) {
      throw new ServerError('NOT_FOUND', 'Review not found');
    }

    const mediaMap = await loadReviewMediaMap(db, [row.id]);
    const review = mapReviewRow({
      ...row,
      media: mediaMap.get(row.id) || [],
    });

    return res.status(200).json({ review });
  } catch (error) {
    next(error);
  }
};
