const path = require('path');
const AWS = require('@/service/aws');
const ServerError = require('@/utils/serverError');
const { normalizeStatusForStorage } = require('@/components/order/order.service');

const MAX_IMAGES = 5;
const MAX_VIDEOS = 1;
const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024;
const MAX_VIDEO_DURATION_SECONDS = 60;
const MEDIA_KEY_PATTERN = /^reviews\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]+$/i;

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v']);

const BLOCKED_TEXT_PATTERNS = [
  /https?:\/\/\S+/i,
  /\bwww\.\S+/i,
  /\b(fuck|shit|bitch|asshole|bastard|dick|porn|xxx)\b/i,
];

function moderateReviewText(title, comment) {
  const combined = [title, comment]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' ');
  if (!combined) return;

  for (const pattern of BLOCKED_TEXT_PATTERNS) {
    if (pattern.test(combined)) {
      throw new ServerError(
        'INVALID_DATA',
        'Review text contains prohibited links or inappropriate language',
      );
    }
  }
}

function canReviewOrderStatus(status) {
  const value = normalizeStatusForStorage(status);
  return !['cancelled', 'reject', 'merged'].includes(value);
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
    const fileKey = String(item?.file || item?.media_url || '').trim();
    if (!fileKey || !MEDIA_KEY_PATTERN.test(fileKey) || !fileKey.startsWith(prefix)) {
      throw new ServerError('INVALID_DATA', 'Invalid review media file.');
    }

    const mediaType = item.media_type || mediaTypeFromKey(fileKey);
    const ext = path.extname(fileKey).toLowerCase();
    const hasFileSize = item.file_size !== undefined && item.file_size !== null;
    const fileSize = hasFileSize ? Number(item.file_size) : null;
    const mimeType = item.mime_type ? String(item.mime_type).trim().toLowerCase() : null;

    if (mediaType === 'video') {
      videos += 1;
      if (hasFileSize && fileSize > MAX_VIDEO_SIZE_BYTES) {
        throw new ServerError('INVALID_DATA', 'Video size must not exceed 50 MB.');
      }
      if (mimeType && !ALLOWED_VIDEO_MIMES.has(mimeType)) {
        throw new ServerError('INVALID_DATA', `Unsupported video MIME type: ${mimeType}`);
      }
      if (ext && !ALLOWED_VIDEO_EXTS.has(ext)) {
        throw new ServerError('INVALID_DATA', `Unsupported video file extension: ${ext}`);
      }
      if (
        item.duration_seconds !== undefined &&
        item.duration_seconds !== null &&
        Number(item.duration_seconds) > MAX_VIDEO_DURATION_SECONDS
      ) {
        throw new ServerError(
          'INVALID_DATA',
          `Video duration must not exceed ${MAX_VIDEO_DURATION_SECONDS} seconds.`,
        );
      }
    } else {
      images += 1;
      if (hasFileSize && fileSize > MAX_IMAGE_SIZE_BYTES) {
        throw new ServerError('INVALID_DATA', 'Each image must be 10 MB or smaller.');
      }
      if (mimeType && !ALLOWED_IMAGE_MIMES.has(mimeType)) {
        throw new ServerError('INVALID_DATA', `Unsupported image MIME type: ${mimeType}`);
      }
      if (ext && !ALLOWED_IMAGE_EXTS.has(ext)) {
        throw new ServerError('INVALID_DATA', `Unsupported image file extension: ${ext}`);
      }
    }
  }

  if (images > MAX_IMAGES) {
    throw new ServerError('INVALID_DATA', `You can add up to ${MAX_IMAGES} photos.`);
  }
  if (videos > MAX_VIDEOS) {
    throw new ServerError('INVALID_DATA', `You can add up to ${MAX_VIDEOS} video.`);
  }

  return list.map((item, index) => {
    const fileKey = String(item.file || item.media_url).trim();
    return {
      file_key: fileKey,
      media_type: item.media_type || mediaTypeFromKey(fileKey),
      sort_order: item.sort_order !== undefined && item.sort_order !== null
        ? Number(item.sort_order)
        : index,
      file_size: item.file_size !== undefined && item.file_size !== null
        ? Number(item.file_size)
        : null,
      mime_type: item.mime_type ? String(item.mime_type).trim().toLowerCase() : null,
      duration_seconds:
        item.duration_seconds !== undefined && item.duration_seconds !== null
          ? Number(item.duration_seconds)
          : null,
    };
  });
}

function mapMediaRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => ({
    id: row.id,
    review_id: row.review_id,
    file: row.file_key,
    url: /^https?:\/\//i.test(String(row.file_key || ''))
      ? row.file_key
      : AWS.generateS3Url(row.file_key),
    media_type: row.media_type,
    sort_order: row.sort_order ?? 0,
    file_size: row.file_size ?? null,
    mime_type: row.mime_type ?? null,
    duration_seconds: row.duration_seconds != null ? Number(row.duration_seconds) : null,
  }));
}

function mapReviewRow(row) {
  return {
    id: row.id,
    order_id: row.order_id,
    order_number: row.order_number || null,
    product_id: row.product_id || null,
    product_name: row.product_name || null,
    product_slug: row.product_slug || null,
    order_item_id: row.order_item_id || null,
    rating: Number(row.rating) || 0,
    title: row.title || '',
    comment: row.comment || '',
    customer_name: customerDisplayName(row.customer_name),
    certified_buyer: true,
    is_approved: row.is_approved !== false,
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
      SELECT id, review_id, media_type, file_key, sort_order, file_size, mime_type, duration_seconds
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
  if (!Array.isArray(media) || media.length === 0) return;

  const values = [];
  const placeholders = media.map((item, i) => {
    const base = i * 7;
    values.push(
      reviewId,
      item.media_type,
      item.file_key,
      item.sort_order,
      item.file_size,
      item.mime_type,
      item.duration_seconds,
    );
    return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`;
  });

  await db.query(
    `
      INSERT INTO review_media (
        review_id, media_type, file_key, sort_order, file_size, mime_type, duration_seconds
      )
      VALUES ${placeholders.join(', ')}
    `,
    values,
  );
}

async function cleanupStorageFiles(urls = []) {
  const uniqueUrls = [...new Set((urls || []).filter(Boolean))];
  if (uniqueUrls.length === 0) return;
  await Promise.allSettled(uniqueUrls.map((url) => AWS.deleteFromS3(url)));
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
  MAX_IMAGE_SIZE_BYTES,
  MAX_VIDEO_SIZE_BYTES,
  MAX_VIDEO_DURATION_SECONDS,
  canReviewOrderStatus,
  customerDisplayName,
  mediaTypeFromKey,
  moderateReviewText,
  assertMediaForParty,
  cleanupStorageFiles,
  mapReviewRow,
  loadOrderForReview,
  assertOrderReviewable,
  loadReviewMediaMap,
  replaceReviewMedia,
  upsertReview,
  upsertOverallReview,
};
