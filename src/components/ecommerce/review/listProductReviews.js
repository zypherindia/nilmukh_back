const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { mapReviewRow, loadReviewMediaMap } = require('./review.helper');

const DEFAULT_LIMIT = 10;

exports.validationSchema = {
  params: Joi.object({
    slug: Joi.string().max(255).required(),
  }),
  query: Joi.object({
    store_id: Schema.uuid().required(),
    offset: Schema.pagination.offset(),
    limit: Joi.number().integer().min(1).max(50).default(DEFAULT_LIMIT),
  }),
};

function emptySummary() {
  return {
    average: 0,
    count: 0,
    breakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
  };
}

exports.controller = async (req, res, next, db) => {
  try {
    const { slug } = req.params;
    const { store_id, offset = 0, limit = DEFAULT_LIMIT } = req.customQuery;
    const productSlug = String(slug || '').trim();

    const product = await db.queryOne(
      `
        SELECT p.id
        FROM products p
        INNER JOIN product_store_details psd
          ON psd.product_id = p.id
          AND psd.store_id = $1
          AND psd.is_active = true
          AND psd.show_on_web = true
        WHERE p.slug = $2
          AND p.is_raw_product = false
        LIMIT 1
      `,
      [store_id, productSlug],
    );

    if (!product) throw new ServerError('NOT_FOUND', 'Product not found');

    const summaryRow = await db.queryOne(
      `
        SELECT
          COUNT(*)::int AS count,
          COALESCE(ROUND(AVG(rating)::numeric, 1), 0) AS average,
          COUNT(*) FILTER (WHERE rating = 5)::int AS r5,
          COUNT(*) FILTER (WHERE rating = 4)::int AS r4,
          COUNT(*) FILTER (WHERE rating = 3)::int AS r3,
          COUNT(*) FILTER (WHERE rating = 2)::int AS r2,
          COUNT(*) FILTER (WHERE rating = 1)::int AS r1
        FROM reviews
        WHERE product_id = $1
      `,
      [product.id],
    );

    const summary = summaryRow && summaryRow.count
      ? {
          average: Number(summaryRow.average) || 0,
          count: Number(summaryRow.count) || 0,
          breakdown: {
            5: Number(summaryRow.r5) || 0,
            4: Number(summaryRow.r4) || 0,
            3: Number(summaryRow.r3) || 0,
            2: Number(summaryRow.r2) || 0,
            1: Number(summaryRow.r1) || 0,
          },
        }
      : emptySummary();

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
        WHERE r.product_id = $1
        ORDER BY r.created_at DESC
        LIMIT $2 OFFSET $3
      `,
      [product.id, limit, offset],
    );

    const mediaMap = await loadReviewMediaMap(db, rows.map((row) => row.id));
    const reviews = rows.map((row) => mapReviewRow({
      ...row,
      media: mediaMap.get(row.id) || [],
    }));

    return res.status(200).json({
      product_id: product.id,
      summary,
      reviews,
      offset,
      limit,
      has_more: reviews.length === limit,
    });
  } catch (error) {
    next(error);
  }
};
