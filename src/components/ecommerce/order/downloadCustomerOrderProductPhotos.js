const path = require('path');
const fs = require('fs/promises');
const { ZipArchive } = require('archiver');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const AWS = require('@/service/aws');
const Vars = require('@/config/var');
const constant = require('@/config/constant');

exports.validationSchema = {
  params: Joi.object({
    order_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    /** zip = desktop, list = mobile individual photos (base64) */
    format: Joi.string().valid('zip', 'list').default('zip'),
  }),
};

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

async function loadOrderPhotos(db, orderId, partyId) {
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

  const rows = await db.queryAll(
    `
      SELECT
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
  const usedNames = new Set();
  const photos = [];

  for (const row of rows) {
    const imageRef = String(row.image || '').trim();
    if (!imageRef) continue;

    const dedupeKey = AWS.resolveS3Key(imageRef) || imageRef;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const productBase = sanitizeName(row.product_name, 'product');
    const nextIndex = (nameCount.get(productBase) || 0) + 1;
    nameCount.set(productBase, nextIndex);

    const ext = fileExtension(dedupeKey);
    // Auto unique names: Product_1.jpg, Product_2.jpg (never overwrite)
    let fileName = `${productBase}_${nextIndex}.${ext}`;
    let suffix = nextIndex;
    while (usedNames.has(fileName.toLowerCase())) {
      suffix += 1;
      fileName = `${productBase}_${suffix}.${ext}`;
    }
    usedNames.add(fileName.toLowerCase());
    nameCount.set(productBase, suffix);

    photos.push({
      imageRef,
      fileName,
    });
  }

  if (!photos.length) {
    throw new ServerError('NOT_FOUND', 'No product photos found for this order');
  }

  return { order, photos };
}

function withResolvedFileName(entry, loaded) {
  const ext = fileExtension(loaded.key, loaded.contentType);
  const base = String(entry.fileName).replace(/\.[^.]+$/, '');
  return `${base}.${ext}`;
}

/** Mobile: same-origin base64 list (no CDN CORS). */
async function sendPhotoList(res, order, photos) {
  const payload = [];

  for (const photo of photos) {
    const loaded = await loadImage(photo.imageRef);
    if (!loaded?.buffer?.length) continue;

    const fileName = withResolvedFileName(photo, loaded);
    payload.push({
      file_name: fileName,
      content_type: loaded.contentType || 'image/jpeg',
      data_base64: loaded.buffer.toString('base64'),
    });
  }

  if (!payload.length) {
    throw new ServerError('NOT_FOUND', 'No product photos available to download');
  }

  return res.status(200).json({
    order_number: order.order_number,
    photos: payload,
  });
}

/** Desktop: one ZIP download. */
async function sendZip(res, next, order, photos) {
  const files = [];

  for (const entry of photos) {
    const loaded = await loadImage(entry.imageRef);
    if (!loaded?.buffer?.length) continue;
    files.push({
      name: withResolvedFileName(entry, loaded),
      buffer: loaded.buffer,
    });
  }

  if (!files.length) {
    throw new ServerError('NOT_FOUND', 'No product photos available to download');
  }

  const zipName = `order_${sanitizeName(order.order_number, order.id)}_photos.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);

  const archive = new ZipArchive({ zlib: { level: 9 } });
  archive.on('error', (error) => {
    if (!res.headersSent) {
      next(error);
      return;
    }
    res.destroy(error);
  });

  archive.pipe(res);
  for (const file of files) {
    archive.append(file.buffer, { name: file.name });
  }
  await archive.finalize();
}

exports.controller = async (req, res, next, db) => {
  try {
    const { order_id } = req.params;
    const { party_id } = req.customer;
    const format = req.customQuery?.format || 'zip';
    const { order, photos } = await loadOrderPhotos(db, order_id, party_id);

    if (format === 'list') {
      return sendPhotoList(res, order, photos);
    }

    await sendZip(res, next, order, photos);
  } catch (error) {
    next(error);
  }
};
