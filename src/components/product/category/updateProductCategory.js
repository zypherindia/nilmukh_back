const Joi = require('joi');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const Schema = require('@/config/validationSchema');
const { resolveCategoryTypeFields } = require('./productCategoryType.helper');

exports.validationSchema = {
  params: Joi.object({
    category_id: Joi.string().uuid().required(),
  }),

  body: Joi.object({
    name: Joi.string().min(1).max(255).required(),
    description: Joi.string().max(500).allow('').optional(),
    store_id: Joi.string().uuid().optional(),
    parent_id: Joi.string().uuid().allow(null).optional(),
    slug: Joi.string().max(255).allow(null, ''),
    prefix: Joi.string().max(20).pattern(/^[A-Za-z0-9]+$/).allow(null, '').optional(),
    seo_title: Joi.string().max(255).allow(null, ''),
    seo_description: Joi.string().allow(null, ''),
    category_type_id: Schema.uuid().allow(null, '').optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { category_id } = req.params;
  const {
    name,
    description,
    parent_id,
    slug,
    prefix,
    seo_title,
    seo_description,
    category_type_id,
  } = req.body;

  const db = await Database.getConnection();

  try {
    const existingCategory = await db.queryOne(
      'SELECT * FROM product_categories WHERE id = $1',
      [category_id],
    );
    if (!existingCategory) throw new ServerError('NOT_FOUND', 'Product Category not found');

    const nextSlug = slug !== undefined ? (slug || null) : existingCategory.slug;
    const nextPrefix = prefix !== undefined
      ? (prefix ? String(prefix).trim().toUpperCase() : null)
      : existingCategory.prefix;
    const nextSeoTitle = seo_title !== undefined ? (seo_title || null) : existingCategory.seo_title;
    const nextSeoDescription = seo_description !== undefined ? (seo_description || null) : existingCategory.seo_description;
    const nextParentId = parent_id !== undefined ? (parent_id || null) : existingCategory.parent_id;

    let nextCategoryTypeId = existingCategory.category_type_id;
    let nextProductType = existingCategory.product_type;

    if (category_type_id !== undefined) {
      const typeFields = await resolveCategoryTypeFields(
        db,
        existingCategory.store_id,
        category_type_id || null,
        nextParentId,
      );
      nextCategoryTypeId = typeFields.category_type_id;
      nextProductType = typeFields.product_type;
    } else if (nextParentId) {
      nextCategoryTypeId = null;
      nextProductType = null;
    }

    if (nextSlug) {
      const existingSlug = await db.queryOne(
        'SELECT id FROM product_categories WHERE store_id = $1 AND slug = $2 AND id != $3',
        [existingCategory.store_id, nextSlug, category_id],
      );
      if (existingSlug) throw new ServerError('INVALID_DATA', 'Slug already exists for this store');
    }

    if (nextPrefix) {
      const existingPrefix = await db.queryOne(
        `SELECT id FROM product_categories
         WHERE store_id = $1 AND lower(trim(prefix)) = lower($2) AND id != $3`,
        [existingCategory.store_id, nextPrefix, category_id],
      );
      if (existingPrefix) {
        throw new ServerError('ALREADY_EXISTS', 'Category prefix already exists in this store');
      }
    }

    if (nextParentId) {
      const parentCategory = await db.queryOne(
        'SELECT id FROM product_categories WHERE id = $1 AND store_id = $2',
        [nextParentId, existingCategory.store_id],
      );
      if (!parentCategory) throw new ServerError('NOT_FOUND', 'Parent category not found');
    }

    const category = await db.namedQueryOne(`
        UPDATE product_categories
        SET
          name = $name,
          description = $description,
          parent_id = $parent_id,
          slug = $slug,
          prefix = $prefix,
          seo_title = $seo_title,
          seo_description = $seo_description,
          product_type = $product_type::product_type,
          category_type_id = $category_type_id,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $category_id
        RETURNING id;
      `, {
      category_id,
      name,
      description,
      parent_id: nextParentId,
      slug: nextSlug,
      prefix: nextPrefix,
      seo_title: nextSeoTitle,
      seo_description: nextSeoDescription,
      product_type: nextProductType,
      category_type_id: nextCategoryTypeId,
    });

    if (!category) throw new ServerError('NOT_FOUND', 'Product Category not found');

    res.status(204).send();
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
