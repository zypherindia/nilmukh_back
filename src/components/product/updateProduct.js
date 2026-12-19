const Joi = require('joi');
const ServerError = require('@/utils/serverError');
const Schema = require('@/config/validationSchema');
const { assertProductUnitForStore } = require('./productUnit.helper');
const {
  specificationsValidationSchema,
  specificationsToJson,
} = require('./productSpecification.helper');

// Update Product

exports.validationSchema = {
  params: Joi.object({
    product_id: Schema.uuid().required(),
  }),

  body: Joi.object({
    category_id: Schema.uuid().required(),
    sub_category_id: Schema.uuid().allow(null).optional(),
    name: Schema.name().optional(),
    supplier_code: Joi.string().max(50).required(),
    model: Joi.string().max(100).required(),
    variant: Joi.string().max(100).allow('').optional(),
    purchase_price: Joi.number().min(0).required(),
    price: Joi.number().min(0).required(),
    wholes_saller_price: Joi.number().greater(0).required(),
    retailer_price: Joi.number().min(0).optional().allow(null).default(0),
    resailer_price: Joi.number().min(0).required(),
    description: Joi.string().max(1000).allow('').required(),
    product_title: Joi.string().allow(null, '').optional(),
    short_description: Joi.string().allow(null, '').optional(),
    long_description: Joi.string().allow(null, '').optional(),
    slug: Joi.string().max(255).allow(null, ''),
    highlights: Joi.array().items(Joi.string()).default([]),
    specifications: specificationsValidationSchema,
    seo_title: Joi.string().max(255).allow(null, ''),
    seo_description: Joi.string().allow(null, ''),
    is_raw_product: Joi.boolean().default(false),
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
  const { product_id } = req.params;
  const {
    name,
    supplier_code,
    model,
    variant,
    purchase_price,
    price,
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
    category_id,
    sub_category_id,
    is_raw_product,
    store_id,
    unit_id,
    qty,
  } = req.body;

  req.user.generalPermissionCheck('product.update');
  req.user.permissionCheck(store_id, 'product.update');
  await assertProductUnitForStore(db, unit_id || null, store_id);

  const existingPsd = await db.queryOne(`
    SELECT psd.purchase_price, psd.purchase_fifo_rate
    FROM product_store_details psd
    WHERE psd.product_id = $1 AND psd.store_id = $2 AND psd.is_active = true
  `, [product_id, store_id]);
  if (!existingPsd) throw new ServerError('NOT_FOUND', 'Product not found for this store');

  const store = await db.queryOne('SELECT id, prefix FROM stores WHERE id = $1', [store_id]);
  if (!store) throw new ServerError('NOT_FOUND', 'Store not found');

  const normalizedName = String(name || '').trim();
  const normalizedSupplierCode = String(supplier_code || '').trim();
  const normalizedModel = String(model || '').trim();
  const normalizedVariant = String(variant || '').trim();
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
    const existingSlug = await db.queryOne(
      'SELECT id FROM products WHERE slug = $1 AND id != $2',
      [normalizedSlug, product_id],
    );
    if (existingSlug) throw new ServerError('INVALID_DATA', 'Slug already exists');
  }

  let purchaseFifoRate = Number(existingPsd.purchase_fifo_rate || existingPsd.purchase_price || purchase_price);
  if (Number(existingPsd.purchase_price) !== Number(purchase_price)) {
    purchaseFifoRate = (purchaseFifoRate + Number(purchase_price)) / 2;
  }

  const product = await db.namedQueryOne(`
        UPDATE products
        SET
          name = $name,
          category_id = $category_id,
          description = $description,
          product_title = $product_title,
          short_description = $short_description,
          long_description = $long_description,
          slug = $slug,
          highlights = $highlights::jsonb,
          specifications = $specifications::jsonb,
          seo_title = $seo_title,
          seo_description = $seo_description,
          sub_category_id = $sub_category_id,
          is_raw_product = $is_raw_product,
          meta = COALESCE(meta, '{}'::jsonb) || $meta::jsonb,
          unit_id = $unit_id,
          qty = $qty
        WHERE id = $product_id
        RETURNING id;
      `, {
    product_id,
    category_id,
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
    sub_category_id: sub_category_id || null,
    is_raw_product,
    meta: JSON.stringify(meta),
    unit_id: unit_id || null,
    qty: normalizedQty,
  });

  if (!product) throw new ServerError('NOT_FOUND', 'Product not found');

  await db.namedQueryOne(`
    UPDATE product_store_details
    SET
      purchase_price = $purchase_price,
      purchase_fifo_rate = $purchase_fifo_rate,
      price = $wholes_saller_price,
      wholes_saller_price = $wholes_saller_price,
      retailer_price = $retailer_price,
      resailer_price = $resailer_price,
      updated_by = $updated_by,
      updated_at = CURRENT_TIMESTAMP
    WHERE product_id = $product_id AND store_id = $store_id
    RETURNING id
  `, {
    product_id,
    store_id,
    purchase_price,
    purchase_fifo_rate: purchaseFifoRate,
    wholes_saller_price,
    retailer_price: retailer_price ?? 0,
    resailer_price,
    updated_by: req.user.id,
  });

  res.status(204).send();
};
