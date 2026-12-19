const path = require('path');
const fs = require('fs/promises');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const ServerError = require('@/utils/serverError');
const AWS = require('@/service/aws');
const Vars = require('@/config/var');
const constant = require('@/config/constant');

function sanitizeName(value, fallback = 'item') {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^\w.-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function fileExtension(keyOrUrl, contentType = '') {
  const fromPath = path.extname(String(keyOrUrl || '')).replace(/^\./, '').toLowerCase();
  if (fromPath && fromPath.length <= 5) {
    return fromPath === 'jpeg' ? 'jpg' : fromPath;
  }
  const mime = String(contentType).toLowerCase();
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  return 'jpg';
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || '').trim());
}

function parseS3Location(imageRef) {
  const raw = String(imageRef || '').trim();
  if (!raw) return null;

  if (!isHttpUrl(raw)) {
    const key = AWS.resolveS3Key(raw);
    if (!key) return null;
    return { bucket: Vars.aws.s3.bucket, key };
  }

  try {
    const url = new URL(raw);
    const host = url.hostname;
    const pathname = decodeURIComponent(url.pathname.replace(/^\//, ''));

    let match = host.match(/^(.+)\.s3[.-]([a-z0-9-]+)\.amazonaws\.com$/i);
    if (match) {
      return { bucket: match[1], key: pathname };
    }

    match = host.match(/^s3[.-]([a-z0-9-]+)\.amazonaws\.com$/i);
    if (match && pathname.includes('/')) {
      const slash = pathname.indexOf('/');
      return {
        bucket: pathname.slice(0, slash),
        key: pathname.slice(slash + 1),
      };
    }

    const key = AWS.resolveS3Key(raw);
    if (!key) return null;
    return { bucket: Vars.aws.s3.bucket, key };
  } catch {
    return null;
  }
}

async function bufferFromHttp(url) {
  const response = await fetch(url);
  if (!response.ok) return null;
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) return null;
  return {
    buffer,
    contentType: response.headers.get('content-type') || 'image/jpeg',
    key: AWS.resolveS3Key(url) || url,
  };
}

async function bufferFromS3(bucket, key) {
  const response = await AWS.s3.send(new GetObjectCommand({
    Bucket: bucket,
    Key: key,
  }));
  const chunks = [];
  for await (const chunk of response.Body) {
    chunks.push(chunk);
  }
  return {
    buffer: Buffer.concat(chunks),
    contentType: response.ContentType || 'image/jpeg',
    key,
  };
}

async function bufferFromLocal(key) {
  const localPath = path.join(constant.fileStoragePath, key.replace(/^\//, ''));
  const buffer = await fs.readFile(localPath);
  return {
    buffer,
    contentType: 'image/jpeg',
    key,
  };
}

/** Server-side image load (avoids browser CORS). */
async function loadImage(imageRef) {
  const raw = String(imageRef || '').trim();
  if (!raw) return null;

  if (isHttpUrl(raw)) {
    try {
      const httpImage = await bufferFromHttp(raw);
      if (httpImage?.buffer?.length) return httpImage;
    } catch {
      // fall through
    }
  }

  const location = parseS3Location(raw);
  if (!location?.key) return null;

  const buckets = [...new Set([location.bucket, Vars.aws.s3.bucket].filter(Boolean))];
  for (const bucket of buckets) {
    try {
      const s3Image = await bufferFromS3(bucket, location.key);
      if (s3Image?.buffer?.length) return s3Image;
    } catch {
      // next
    }
  }

  try {
    const localImage = await bufferFromLocal(location.key);
    if (localImage?.buffer?.length) return localImage;
  } catch {
    // ignore
  }

  return null;
}

function buildFileName(productName, sequenceNo, imageRef, contentType) {
  const productBase = sanitizeName(productName, 'product');
  const seq = Number(sequenceNo) > 0 ? Number(sequenceNo) : 1;
  const ext = fileExtension(AWS.resolveS3Key(imageRef) || imageRef, contentType);
  return `${productBase}_${seq}.${ext}`;
}

async function assertCustomerOrder(db, orderId, partyId) {
  const order = await db.queryOne(
    `
      SELECT o.id, o.order_number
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

/**
 * Unique product images for an order (with product_images.id).
 */
async function listOrderPhotoRows(db, orderId) {
  const rows = await db.queryAll(
    `
      SELECT
        pi.id AS image_id,
        oi.product_id,
        COALESCE(NULLIF(TRIM(p.product_title), ''), p.name, 'Product') AS product_name,
        pi.image,
        pi.sequence_no
      FROM order_items oi
      INNER JOIN products p ON p.id = oi.product_id
      INNER JOIN product_images pi ON pi.product_id = oi.product_id
      WHERE oi.order_id = $1
        AND pi.image IS NOT NULL
        AND BTRIM(pi.image) <> ''
      ORDER BY oi.created_at ASC, pi.sequence_no ASC NULLS LAST, pi.id ASC
    `,
    [orderId],
  );

  const seen = new Set();
  const nameCount = new Map();
  const photos = [];

  for (const row of rows) {
    const imageRef = String(row.image || '').trim();
    if (!imageRef || !row.image_id) continue;

    const dedupeKey = AWS.resolveS3Key(imageRef) || imageRef;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const productBase = sanitizeName(row.product_name, 'product');
    const used = nameCount.get(productBase) || 0;
    nameCount.set(productBase, used + 1);
    const seq = Number(row.sequence_no) > 0 ? Number(row.sequence_no) : used + 1;
    const ext = fileExtension(dedupeKey);

    photos.push({
      image_id: row.image_id,
      imageRef,
      product_name: row.product_name,
      sequence_no: seq,
      file_name: `${productBase}_${seq}.${ext}`,
    });
  }

  return photos;
}

async function getOrderProductImage(db, orderId, partyId, imageId) {
  await assertCustomerOrder(db, orderId, partyId);

  const item = await db.queryOne(
    `
      SELECT
        pi.id,
        pi.image,
        pi.sequence_no,
        COALESCE(NULLIF(TRIM(p.product_title), ''), p.name, 'Product') AS product_name
      FROM product_images pi
      INNER JOIN products p ON p.id = pi.product_id
      INNER JOIN order_items oi ON oi.product_id = pi.product_id
      INNER JOIN orders o ON o.id = oi.order_id
      WHERE pi.id = $1::uuid
        AND oi.order_id = $2::uuid
        AND o.party_id = $3
        AND o."from" = 'ecommerce'
        AND pi.image IS NOT NULL
        AND BTRIM(pi.image) <> ''
      LIMIT 1
    `,
    [imageId, orderId, partyId],
  );

  if (!item?.image) {
    throw new ServerError('NOT_FOUND', 'Image record not found');
  }

  return item;
}

module.exports = {
  sanitizeName,
  fileExtension,
  loadImage,
  buildFileName,
  assertCustomerOrder,
  listOrderPhotoRows,
  getOrderProductImage,
};
