const Joi = require('joi');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    search: Joi.string().allow('').default(''),
    type: Joi.string().valid('customer', 'supplier').optional(),
    deal_type: Joi.string().valid('wholes_seller', 'retailer', 'reseller', 'supplier').optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id } = req.params;
  const { search, type, deal_type } = req.customQuery;

  let where = `WHERE store_id = $store_id AND is_deleted = true AND type != 'store'`;
  if (type) where += ' AND type = $type';
  if (deal_type) where += ' AND deal_type = $deal_type';
  if (search) {
    where += `
      AND (
        name ILIKE '%' || $search || '%' OR
        phone_number ILIKE '%' || $search || '%' OR
        COALESCE(code, '') ILIKE '%' || $search || '%'
      )
    `;
  }

  const restored = await db.namedQueryAll(`
    UPDATE parties
    SET is_deleted = false, updated_at = NOW(), updated_by = $updated_by
    ${where}
    RETURNING id
  `, { store_id, search, type, deal_type, updated_by: req.user.id });

  res.status(200).json({ restored_count: restored.length });
};
