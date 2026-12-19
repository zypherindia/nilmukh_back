const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
    search: Joi.string().allow('').default(''),
    type: Joi.string().valid('customer', 'supplier').optional(),
    deal_type: Joi.string().valid('wholes_seller', 'retailer', 'reseller', 'supplier').optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const { offset, limit, search, type, deal_type } = req.customQuery;
  const db = await Database.getConnection();

  try {
    let where = 'WHERE p.store_id = $store_id AND p.is_deleted = true AND p.type != \'store\' ';
    if (type) where += 'AND p.type = $type ';
    if (deal_type) where += 'AND p.deal_type = $deal_type ';
    if (search) {
      where += `
        AND (
          p.name ILIKE '%' || $search || '%' OR
          p.phone_number ILIKE '%' || $search || '%' OR
          COALESCE(p.code, '') ILIKE '%' || $search || '%'
        )
      `;
    }

    const parties = await db.namedQueryAll(`
      SELECT p.*, c.name AS city_name, s.name AS state_name
      FROM parties p
      LEFT JOIN cities c ON c.id = p.city_id
      LEFT JOIN states s ON s.id = p.state_id
      ${where}
      ORDER BY p.updated_at DESC
      OFFSET $offset LIMIT $limit
    `, { store_id, offset, limit, search, type, deal_type });

    res.status(200).json(parties);
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
