const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { loadReviewMediaMap, mapReviewRow } = require('./review.helper');

const DEFAULT_LIMIT = 12;

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    offset: Schema.pagination.offset(),
    limit: Joi.number().integer().min(1).max(50).default(DEFAULT_LIMIT),
    min_rating: Joi.number().integer().min(1).max(5).optional(),
    has_media: Joi.boolean().optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  try {
    const {
      store_id,
      offset = 0,
      limit = DEFAULT_LIMIT,
      min_rating,
      has_media,
    } = req.customQuery;

    const params = [store_id];
    const conditions = [
      'r.store_id = $1',
      'r.is_approved = true',
      'r.is_deleted = false',
    ];

    if (min_rating) {
      params.push(min_rating);
      conditions.push(`r.rating >= $${params.length}`);
    }

    if (has_media === true) {
      conditions.push('EXISTS (SELECT 1 FROM review_media rm WHERE rm.review_id = r.id)');
    }

    params.push(limit, offset);
    const limitIdx = params.length - 1;
    const offsetIdx = params.length;

    const rows = await db.queryAll(
      `
        SELECT *
        FROM (
          SELECT DISTINCT ON (r.order_id, r.party_id)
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
          WHERE ${conditions.join(' AND ')}
            AND (NULLIF(TRIM(r.comment), '') IS NOT NULL OR NULLIF(TRIM(r.title), '') IS NOT NULL)
          ORDER BY
            r.order_id,
            r.party_id,
            (r.product_id IS NULL) DESC,
            r.created_at DESC
        ) deduped
        ORDER BY deduped.created_at DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}
      `,
      params,
    );

    const mediaMap = await loadReviewMediaMap(db, rows.map((row) => row.id));
    const reviews = rows.map((row) =>
      mapReviewRow({
        ...row,
        media: mediaMap.get(row.id) || [],
      }),
    );

    return res.status(200).json({
      reviews,
      offset,
      limit,
      has_more: reviews.length === limit,
    });
  } catch (error) {
    next(error);
  }
};
