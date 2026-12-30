const path = require('path');
const ServerError = require('@/utils/serverError');
const { normalizeStatusForStorage } = require('@/components/order/order.service');

const MAX_IMAGES = 6;
const MAX_VIDEOS = 2;
const MEDIA_KEY_PATTERN = /^reviews\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/i;

function canReviewOrderStatus(status) {
  const value = normalizeStatusForStorage(status);
  return value === 'delivered' || value === 'completed';
}

function customerDisplayName(name) {
  const first = String(name || '').trim().split(/\s+/)[0];
  return first || 'Customer';
}

function mediaTypeFromKey(fileKey) {
  const ext = path.extname(String(fileKey || '')).toLowerCase().replace('.', '');
  if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video';
  return 'image';
}

function assertMediaForParty(partyId, media = []) {
  const list = Array.isArray(media) ? media : [];
  if (list.length > MAX_IMAGES + MAX_VIDEOS) {
    throw new ServerError('INVALID_DATA', 'Too many photos and videos on this review.');
  }

  let images = 0;
  let videos = 0;
  const prefix = `reviews/${partyId}/`;

  for (const item of list) {
    const fileKey = String(item?.file || '').trim();
    if (!fileKey || !MEDIA_KEY_PATTERN.test(fileKey) || !fileKey.startsWith(prefix)) {
      throw new ServerError('INVALID_DATA', 'Invalid review media file.');
    }

    const mediaType = item.media_type || mediaTypeFromKey(fileKey);
    if (mediaType === 'video') videos += 1;
    else images += 1;
  }

  if (images > MAX_IMAGES) {
    throw new ServerError('INVALID_DATA', `You can add up to ${MAX_IMAGES} photos.`);
  }
  if (videos > MAX_VIDEOS) {
    throw new ServerError('INVALID_DATA', `You can add up to ${MAX_VIDEOS} videos.`);
  }

  return list.map((item, index) => {
    const fileKey = String(item.file).trim();
    return {
      file_key: fileKey,
      media_type: item.media_type || mediaTypeFromKey(fileKey),
      sort_order: index,
    };
  });
}

function mapMediaRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => ({
    id: row.id,
    file: row.file_key,
    media_type: row.media_type,
  }));
}

function mapReviewRow(row) {
  return {
    id: row.id,
    order_id: row.order_id,
    product_id: row.product_id || null,
    order_item_id: row.order_item_id || null,
    rating: Number(row.rating) || 0,
    title: row.title || '',
    comment: row.comment || '',
    customer_name: customerDisplayName(row.customer_name),
    certified_buyer: true,
    created_at: row.created_at,
    updated_at: row.updated_at,
    media: mapMediaRows(row.media),
  };
}

async function loadOrderForReview(db, orderId, partyId) {
  const order = await db.queryOne(
    `
      SELECT
        o.id,
        o.store_id,
        o.party_id,
        o.status,
        o."from"
      FROM orders o
      WHERE o.id = $1
        AND o.party_id = $2
        AND o."from" = 'ecommerce'
    `,
    [orderId, partyId],
  );

  if (!order) {
    throw new ServerError('NOT_FOUND', 'Order not found');
  }

  return order;
}

function assertOrderReviewable(order) {
  if (!canReviewOrderStatus(order.status)) {
    throw new ServerError(
      'FORBIDDEN',
      'You can review this order after it is delivered.',
    );
  }
}

async function loadReviewMediaMap(db, reviewIds) {
  const map = new Map();
  if (!reviewIds.length) return map;

  const rows = await db.queryAll(
    `
      SELECT id, review_id, media_type, file_key, sort_order
      FROM review_media
      WHERE review_id = ANY($1::uuid[])
      ORDER BY sort_order ASC, created_at ASC
    `,
    [reviewIds],
  );

  for (const row of rows) {
    const list = map.get(row.review_id) || [];
    list.push(row);
    map.set(row.review_id, list);
  }

  return map;
}

async function replaceReviewMedia(db, reviewId, media) {
  await db.query('DELETE FROM review_media WHERE review_id = $1', [reviewId]);
  for (const item of media) {
    await db.query(
      `
        INSERT INTO review_media (review_id, media_type, file_key, sort_order)
        VALUES ($1, $2, $3, $4)
      `,
      [reviewId, item.media_type, item.file_key, item.sort_order],
    );
  }
}

async function upsertReview(db, payload) {
  const existing = await db.queryOne(
    `
      SELECT id
      FROM reviews
      WHERE order_id = $1
        AND party_id = $2
        AND product_id = $3
      LIMIT 1
    `,
    [payload.order_id, payload.party_id, payload.product_id],
  );

  if (existing) {
    return db.queryOne(
      `
        UPDATE reviews
        SET
          rating = $2,
          title = $3,
          comment = $4,
          order_item_id = COALESCE($5, order_item_id),
          updated_at = NOW()
        WHERE id = $1
        RETURNING *
      `,
      [
        existing.id,
        payload.rating,
        payload.title,
        payload.comment,
        payload.order_item_id,
      ],
    );
  }

  return db.queryOne(
    `
      INSERT INTO reviews (
        store_id,
        order_id,
        party_id,
        product_id,
        order_item_id,
        rating,
        title,
        comment
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `,
    [
      payload.store_id,
      payload.order_id,
      payload.party_id,
      payload.product_id,
      payload.order_item_id,
      payload.rating,
      payload.title,
      payload.comment,
    ],
  );
}

async function upsertOverallReview(db, payload) {
  const existing = await db.queryOne(
    `
      SELECT id
      FROM reviews
      WHERE order_id = $1
        AND party_id = $2
        AND product_id IS NULL
      LIMIT 1
    `,
    [payload.order_id, payload.party_id],
  );

  if (existing) {
    return db.queryOne(
      `
        UPDATE reviews
        SET
          rating = $2,
          title = $3,
          comment = $4,
          updated_at = NOW()
        WHERE id = $1
        RETURNING *
      `,
      [existing.id, payload.rating, payload.title, payload.comment],
    );
  }

  return db.queryOne(
    `
      INSERT INTO reviews (
        store_id,
        order_id,
        party_id,
        product_id,
        order_item_id,
        rating,
        title,
        comment
      )
      VALUES ($1, $2, $3, NULL, NULL, $4, $5, $6)
      RETURNING *
    `,
    [
      payload.store_id,
      payload.order_id,
      payload.party_id,
      payload.rating,
      payload.title,
      payload.comment,
    ],
  );
}

module.exports = {
  MAX_IMAGES,
  MAX_VIDEOS,
  canReviewOrderStatus,
  customerDisplayName,
  mediaTypeFromKey,
  assertMediaForParty,
  mapReviewRow,
  loadOrderForReview,
  assertOrderReviewable,
  loadReviewMediaMap,
  replaceReviewMedia,
  upsertReview,
  upsertOverallReview,
};
