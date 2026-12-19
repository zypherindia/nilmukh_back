const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const FileStorage = require('@/service/fileStorage');
const { assertProductUnitForStore, unitSelectSql } = require('./productUnit.helper');
const { upsertSupplierPartyPrice } = require('./partyProductPrice.helper');
const {
  specificationsValidationSchema,
  specificationsToJson,
} = require('./productSpecification.helper');

// Create Product

exports.validationSchema = {
  body: Joi.object({
    category_id: Schema.uuid().required(),
    sub_category_id: Schema.uuid().allow(null).optional(),
    name: Schema.name().optional(),
    supplier_code: Joi.string().max(50).required(),
    model: Joi.string().max(100).required(),
    variant: Joi.string().max(100).allow('').optional(),
    purchase_price: Joi.number().min(0).required(),
    price: Joi.number().min(0).optional(),
    wholes_saller_price: Joi.number().greater(0).required(),
    retailer_price: Joi.number().min(0).optional().allow(null).default(0),
    resailer_price: Joi.number().min(0).required(),
    description: Joi.string().max(1000).allow('').default(''),
    product_title: Joi.string().allow(null, '').optional(),
    short_description: Joi.string().allow(null, '').optional(),
    long_description: Joi.string().allow(null, '').optional(),
    slug: Joi.string().max(255).allow(null, ''),
    highlights: Joi.array().items(Joi.string()).default([]),
    specifications: specificationsValidationSchema,
    seo_title: Joi.string().max(255).allow(null, ''),
    seo_description: Joi.string().allow(null, ''),
    is_raw_product: Joi.boolean().default(false),
    image: Schema.fileName(),
    store_id: Schema.uuid().required(),
    unit_id: Schema.uuid().allow(null).optional(),
    qty: Joi.number().min(0).allow(null).optional(),
  }),
};

/**
 *
 * @param {AppRequest} req
 * @param {DatabaseClient} db
 */
exports.controller = async (req, res, next, db) => {
  const {
    name,
    supplier_code,
    model,
    variant,
    purchase_price,
    category_id,
    sub_category_id,
    wholes_saller_price,
    retailer_price,
    resailer_price,
    description,
    product_title,
    short_description,
    long_description,
    slug,
    highlights,
    specifications,
    seo_title,
    seo_description,
    is_raw_product,
    image,
    store_id,
    unit_id,
    qty,
  } = req.body;

  req.user.generalPermissionCheck('product.create');
  req.user.permissionCheck(store_id, 'product.create');
  await assertProductUnitForStore(db, unit_id || null, store_id);

  const store = await db.queryOne('SELECT id, prefix FROM stores WHERE id = $1', [store_id]);
  if (!store) throw new ServerError('NOT_FOUND', 'Store not found');

  const normalizedName = String(name || '').trim();
  const normalizedModel = String(model || '').trim();
  const normalizedVariant = String(variant || '').trim();
  const normalizedSupplierCode = String(supplier_code || '').trim();
  const generatedName = [store.prefix, normalizedSupplierCode, normalizedModel, normalizedVariant]
    .filter(Boolean)
    .join('-');
  const productName = generatedName || normalizedName;
  const meta = {
    supplier_code: normalizedSupplierCode,
    model: normalizedModel,
    variant: normalizedVariant,
  };

  const normalizedQty = qty === '' || qty == null || Number.isNaN(Number(qty)) ? null : Number(qty);
  const normalizedSlug = slug ? String(slug).trim() : null;
  const normalizedHighlights = JSON.stringify(highlights || []);
  const normalizedSpecifications = specificationsToJson(specifications);

  if (normalizedSlug) {
    const existingSlug = await db.queryOne('SELECT id FROM products WHERE slug = $1', [normalizedSlug]);
    if (existingSlug) throw new ServerError('INVALID_DATA', 'Slug already exists');
  }

  const existing = await db.queryOne('SELECT id FROM products WHERE name = $1', [productName]);

  let productId;
  let isNewCatalogRow = false;

  if (existing) {
    productId = existing.id;

    // If this exact product already exists in THIS store, block duplicate create.
    const existingInStore = await db.queryOne(
      'SELECT 1 FROM product_store_details WHERE product_id = $1 AND store_id = $2 AND is_active = true',
      [productId, store_id],
    );
    if (existingInStore) {
      throw new ServerError(
        'ALREADY_EXISTS',
        `Product already exists for this store with same supplier code, model and variant (${normalizedSupplierCode}-${normalizedModel}-${normalizedVariant}).`,
      );
    }

    await db.namedQueryAll(`
      UPDATE products SET
        meta = COALESCE(meta, '{}'::jsonb) || $meta::jsonb,
        description = $description,
        product_title = $product_title,
        short_description = $short_description,
        long_description = $long_description,
        slug = $slug,
        highlights = $highlights::jsonb,
        specifications = $specifications::jsonb,
        seo_title = $seo_title,
        seo_description = $seo_description,
        category_id = $category_id,
        sub_category_id = $sub_category_id,
        unit_id = $unit_id,
        qty = $qty
      WHERE id = $product_id
    `, {
      product_id: productId,
      meta: JSON.stringify(meta),
      description,
      product_title: product_title || null,
      short_description: short_description || null,
      long_description: long_description || null,
      slug: normalizedSlug,
      highlights: normalizedHighlights,
      specifications: normalizedSpecifications,
      seo_title: seo_title || null,
      seo_description: seo_description || null,
      category_id,
      sub_category_id: sub_category_id || null,
      unit_id: unit_id || null,
      qty: normalizedQty,
    });
  } else {
    const inserted = await db.namedQueryOne(`
        INSERT INTO products (
          name, description, product_title, short_description, long_description, slug, highlights, specifications,
          seo_title, seo_description, category_id, sub_category_id, is_raw_product, meta, unit_id, qty
        )
        VALUES (
          $name, $description, $product_title, $short_description, $long_description, $slug, $highlights::jsonb, $specifications::jsonb,
          $seo_title, $seo_description, $category_id, $sub_category_id, $is_raw_product, $meta::jsonb, $unit_id, $qty
        )
        RETURNING id
      `, {
      name: productName,
      description,
      product_title: product_title || null,
      short_description: short_description || null,
      long_description: long_description || null,
      slug: normalizedSlug,
      highlights: normalizedHighlights,
      specifications: normalizedSpecifications,
      seo_title: seo_title || null,
      seo_description: seo_description || null,
      category_id,
      sub_category_id: sub_category_id || null,
      is_raw_product,
      meta: JSON.stringify(meta),
      unit_id: unit_id || null,
      qty: normalizedQty,
    });
    productId = inserted.id;
    isNewCatalogRow = true;
  }

  await db.namedQueryOne(`
    INSERT INTO product_store_details (
      product_id, store_id, purchase_price, purchase_fifo_rate, price,
      wholes_saller_price, retailer_price, resailer_price,
      is_active, created_by, updated_by
    ) VALUES (
      $product_id, $store_id, $purchase_price, $purchase_fifo_rate, $wholes_saller_price,
      $wholes_saller_price, $retailer_price, $resailer_price,
      true, $created_by, $updated_by
    )
    ON CONFLICT (product_id, store_id) DO UPDATE SET
      purchase_price = EXCLUDED.purchase_price,
      purchase_fifo_rate = EXCLUDED.purchase_fifo_rate,
      price = EXCLUDED.wholes_saller_price,
      wholes_saller_price = EXCLUDED.wholes_saller_price,
      retailer_price = EXCLUDED.retailer_price,
      resailer_price = EXCLUDED.resailer_price,
      is_active = true,
      updated_by = EXCLUDED.updated_by,
      updated_at = CURRENT_TIMESTAMP
  `, {
    product_id: productId,
    store_id,
    purchase_price,
    purchase_fifo_rate: purchase_price,
    wholes_saller_price,
    retailer_price: retailer_price ?? 0,
    resailer_price,
    created_by: req.user.id,
    updated_by: req.user.id,
  });

  await upsertSupplierPartyPrice(db, {
    productId,
    storeId: store_id,
    supplierCode: normalizedSupplierCode,
    price: purchase_price,
  });

  if (isNewCatalogRow && !is_raw_product) {
    const product_launch = await db.namedQueryOne(`
      INSERT INTO product_launches (product_id)
      VALUES ($product_id)
      RETURNING *
    `, { product_id: productId });

    const now = new Date();

    const prioritySchedule = [
      { type: 'a', delayMinutes: 0, durationMinutes: 2 },
      { type: 'b', delayMinutes: 2, durationMinutes: 2 },
      { type: 'c', delayMinutes: 4, durationMinutes: 2880 },
    ];

    const allStores = await db.queryAll(`SELECT id FROM stores`);

    for (const { type, delayMinutes, durationMinutes } of prioritySchedule) {
      const visibleFrom = new Date(now.getTime() + delayMinutes * 60 * 1000);
      const visibleUpto = new Date(visibleFrom.getTime() + durationMinutes * 60 * 1000);

      for (const st of allStores) {
        await db.namedQueryOne(`
          INSERT INTO notifications (product_launch_id, priority_type, title, body, visible_from, visible_upto, product_id, store_id)
          VALUES ($product_launch_id, $priority_type, $title, $body, $visible_from, $visible_upto, $product_id, $store_id)
          RETURNING *
        `, {
          product_launch_id: product_launch.id,
          priority_type: type,
          title: `New Product Launch: ${productName}`,
          body: `Check out our new product - ${productName}`,
          visible_from: visibleFrom,
          visible_upto: visibleUpto,
          product_id: productId,
          store_id: st.id,
        });
      }
    }
  }

  const newImage = image ? FileStorage.handleNewFileSave(image) : null;
  if (newImage) {
    await db.namedQueryAll(`
      INSERT INTO product_images (product_id, image) VALUES ($product_id, $image)
    `, { product_id: productId, image: newImage });
  }

  const payload = await db.namedQueryOne(`
    SELECT
      p.*,
      (${unitSelectSql}) AS unit,
      psd.store_id,
      psd.purchase_price,
      psd.purchase_fifo_rate,
      psd.price,
      psd.wholes_saller_price,
      psd.retailer_price,
      psd.resailer_price,
      psd.is_active AS store_detail_active,
      psd.show_on_web
    FROM products p
    INNER JOIN product_store_details psd ON psd.product_id = p.id AND psd.store_id = $store_id AND psd.is_active = true
    LEFT JOIN product_units pu ON pu.id = p.unit_id
    WHERE p.id = $product_id
  `, { product_id: productId, store_id });

  res.status(200).json(payload);
};
