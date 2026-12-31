const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  assertMediaForParty,
  assertOrderReviewable,
  loadOrderForReview,
  loadReviewMediaMap,
  mapReviewRow,
  moderateReviewText,
  replaceReviewMedia,
  upsertOverallReview,
  upsertReview,
} = require('./review.helper');

const mediaSchema = Joi.array().items(
  Joi.object({
    file: Joi.string().max(500).required(),
    media_type: Joi.string().valid('image', 'video').required(),
    sort_order: Joi.number().integer().min(0).optional(),
    file_size: Joi.number().integer().positive().optional(),
    mime_type: Joi.string().trim().max(100).allow('', null).optional(),
    duration_seconds: Joi.number().min(0).allow(null).optional(),
  }),
).max(6).default([]);

const reviewBodySchema = Joi.object({
  rating: Joi.number().integer().min(1).max(5).required(),
  title: Joi.string().trim().max(200).allow('', null),
  comment: Joi.string().trim().max(2000).allow('', null),
  media: mediaSchema,
});

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    order_review: reviewBodySchema.optional(),
    product_reviews: Joi.array().items(
      reviewBodySchema.keys({
        product_id: Schema.uuid().required(),
        order_item_id: Schema.uuid().allow(null).optional(),
      }),
    ).default([]),
  }).or('order_review', 'product_reviews'),
};

function normalizeText(value) {
  const text = String(value || '').trim();
  return text || null;
}

exports.controller = async (req, res, next, db) => {
  try {
    const { order_id } = req.params;
    const { party_id } = req.customer;
    const { order_review, product_reviews = [] } = req.body;

    const order = await loadOrderForReview(db, order_id, party_id);
    assertOrderReviewable(order);

    const ratedProducts = (product_reviews || []).filter((item) => item?.rating);
    if (!order_review && ratedProducts.length === 0) {
      throw new ServerError('INVALID_DATA', 'Please rate the order or at least one product.');
    }

    const orderItems = await db.queryAll(
      `
        SELECT id, product_id
        FROM order_items
        WHERE order_id = $1
        ORDER BY created_at ASC
      `,
      [order_id],
    );

    const itemsByProduct = new Map();
    for (const item of orderItems) {
      if (!itemsByProduct.has(item.product_id)) {
        itemsByProduct.set(item.product_id, item);
      }
    }

    await db.query('BEGIN');

    try {
      if (order_review) {
        moderateReviewText(order_review.title, order_review.comment);
        const saved = await upsertOverallReview(db, {
          store_id: order.store_id,
          order_id,
          party_id,
          rating: order_review.rating,
          title: normalizeText(order_review.title),
          comment: normalizeText(order_review.comment),
        });
        const media = assertMediaForParty(party_id, order_review.media);
        await replaceReviewMedia(db, saved.id, media);
      }

      for (const item of ratedProducts) {
        moderateReviewText(item.title, item.comment);
        const orderItem = itemsByProduct.get(item.product_id);
        if (!orderItem) {
          throw new ServerError(
            'INVALID_DATA',
            'You can only review products from this order.',
          );
        }

        const saved = await upsertReview(db, {
          store_id: order.store_id,
          order_id,
          party_id,
          product_id: item.product_id,
          order_item_id: item.order_item_id || orderItem.id,
          rating: item.rating,
          title: normalizeText(item.title),
          comment: normalizeText(item.comment),
        });
        const media = assertMediaForParty(party_id, item.media);
        await replaceReviewMedia(db, saved.id, media);
      }

      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }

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

    return res.status(200).json({
      message: 'Thank you for your review.',
      can_review: true,
      has_review: mapped.length > 0,
      order_review: mapped.find((item) => !item.product_id) || null,
      product_reviews: mapped.filter((item) => item.product_id),
    });
  } catch (error) {
    next(error);
  }
};
