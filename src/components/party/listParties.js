const Joi = require('joi');
const Database = require('@/service/database');
const Schema = require('@/config/validationSchema');
const { checkPartyList } = require('@/utils/partyPermission');
const { maskPartyPhones } = require('@/utils/partyPhoneAccess');

// List Parties

exports.validationSchema = {
  params: Joi.object({
    store_id: Schema.uuid().required(),
  }),
  query: Joi.object({
    offset: Schema.pagination.offset(),
    limit: Schema.pagination.limit(),
    search: Joi.string().allow('').default(''),
    type: Joi.string().valid('customer', 'supplier', 'store', 'lead').optional(),
    priority_type: Joi.string().valid('a', 'b', 'c', 'none').optional(),
    deal_type: Joi.string().valid('wholes_seller', 'retailer', 'reseller').optional(),
    party_source: Joi.string().valid('ecommarce', 'store').optional(),
    is_commission_party: Joi.boolean().optional(),
  }),
};

exports.controller = async (req, res, next) => {
  const { store_id } = req.params;
  const {
    offset, limit, search, type, priority_type, deal_type, party_source, is_commission_party,
  } = req.customQuery;

  const db = await Database.getConnection();

  try {
    checkPartyList(req, store_id, type);

    let whereClause = 'where p.store_id = $store_id and p.is_deleted = false ';
    if (type) whereClause += 'and p.type = $type ';
    if (search) {
      whereClause += `
      AND (
            p.name ILIKE '%' || $search || '%' OR
            p.phone_number ILIKE '%' || $search || '%' OR
            COALESCE(p.code, '') ILIKE '%' || $search || '%'
          )
    `;
    }

    if (priority_type) whereClause += 'and p.priority_type = $priority_type ';
    if (deal_type) whereClause += 'and p.deal_type = $deal_type ';
    if (party_source) whereClause += 'and p.party_source = $party_source ';
    if (is_commission_party === true) whereClause += 'and p.is_commission_party = true ';

    const parties = await db.namedQueryAll(`
        SELECT
          p.*,
          c.name AS city_name,
          s.name AS state_name
        FROM parties p
        LEFT JOIN cities c ON c.id = p.city_id
        LEFT JOIN states s ON s.id = p.state_id
        ${whereClause}
        ORDER BY p.name ASC
        OFFSET $offset LIMIT $limit
      `, {
      limit,
      offset,
      store_id,
      type,
      search,
      priority_type,
      deal_type,
      party_source,
    });

    res.status(200).json(maskPartyPhones(req.user, parties, store_id));
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
