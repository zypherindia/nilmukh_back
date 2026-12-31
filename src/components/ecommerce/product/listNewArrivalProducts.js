const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const listEcommerceProducts = require('./listEcommerceProducts');

const DEFAULT_NEW_ARRIVAL_DAYS = 20;

exports.validationSchema = {
  query: Joi.object({
    store_id: Schema.uuid().required(),
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
    days: Joi.number().integer().min(1).max(365).default(DEFAULT_NEW_ARRIVAL_DAYS),
    category_id: Schema.uuid().allow(null).optional(),
    sub_category_id: Schema.uuid().allow(null).optional(),
    collection_id: Schema.uuid().allow(null).optional(),
    category_slug: Joi.string().max(255).allow('').optional(),
    sub_category_slug: Joi.string().max(255).allow('').optional(),
    product_type: Joi.string().valid('men', 'women', 'kids').optional(),
    category_type_id: Schema.uuid().optional(),
    in_stock: Joi.boolean().optional().default(true),
    min_price: Joi.number().min(0).optional(),
    max_price: Joi.number().min(0).optional(),
    sort_by: Joi.string()
      .valid('created_at', 'priority', 'best_seller', 'price_asc', 'price_desc')
      .default('created_at'),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { days = DEFAULT_NEW_ARRIVAL_DAYS, ...rest } = req.customQuery;
  req.customQuery = {
    ...rest,
    new_arrival_days: days,
    sort_by: rest.sort_by || 'created_at',
  };
  return listEcommerceProducts.controller(req, res, next, db);
};
