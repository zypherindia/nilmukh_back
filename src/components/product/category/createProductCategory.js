const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { resolveCategoryTypeFields } = require('./productCategoryType.helper');

exports.validationSchema = {
  body: Joi.object({
    name: Joi.string().min(1).max(255).required(),
    description: Joi.string().max(500).allow(''),
    parent_id: Schema.uuid().allow(null).optional(),
    store_id: Schema.uuid().required(),
    slug: Joi.string().max(255).allow(null, ''),
    prefix: Joi.string().max(20).pattern(/^[A-Za-z0-9]+$/).allow(null, '').optional(),
    seo_title: Joi.string().max(255).allow(null, ''),
    seo_description: Joi.string().allow(null, ''),
    category_type_id: Schema.uuid().allow(null, '').optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const {
    name,
    description,
    parent_id,
    store_id,
    slug,
    prefix,
    seo_title,
    seo_description,
    category_type_id,
  } = req.body;

  const db = await Database.getConnection();
  const normalizedParentId = parent_id || null;

  try {
    if (normalizedParentId) {
      const parentCategory = await db.queryOne(
        'SELECT id FROM product_categories WHERE id = $1 AND store_id = $2',
        [normalizedParentId, store_id],
      );
      if (!parentCategory) throw new ServerError('NOT_FOUND', 'Parent category not found');
    }

    if (slug) {
      const existingSlug = await db.queryOne(
        'SELECT id FROM product_categories WHERE store_id = $1 AND slug = $2',
        [store_id, slug],
      );
      if (existingSlug) throw new ServerError('INVALID_DATA', 'Slug already exists for this store');
    }

    const normalizedPrefix = prefix ? String(prefix).trim().toUpperCase() : null;
    if (normalizedPrefix) {
      const existingPrefix = await db.queryOne(
        `SELECT id FROM product_categories
         WHERE store_id = $1 AND lower(trim(prefix)) = lower($2)`,
        [store_id, normalizedPrefix],
      );
      if (existingPrefix) {
        throw new ServerError('ALREADY_EXISTS', 'Category prefix already exists in this store');
      }
    }

    const typeFields = await resolveCategoryTypeFields(
      db,
      store_id,
      category_type_id || null,
      normalizedParentId,
    );

    const category = await db.namedQueryOne(`
        INSERT INTO product_categories (
          name, description, parent_id, store_id, slug, prefix, seo_title, seo_description,
          product_type, category_type_id
        )
        VALUES (
          $name, $description, $parent_id, $store_id, $slug, $prefix, $seo_title, $seo_description,
          $product_type::product_type, $category_type_id
        )
        RETURNING *
      `, {
      name,
      description,
      parent_id: normalizedParentId,
      store_id,
      slug: slug || null,
      prefix: normalizedPrefix,
      seo_title: seo_title || null,
      seo_description: seo_description || null,
      product_type: typeFields.product_type,
      category_type_id: typeFields.category_type_id,
    });

    res.status(200).json(category);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
