const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const { checkParty } = require('@/utils/partyPermission');
const { maskPartyPhone } = require('@/utils/partyPhoneAccess');
const {
  listCustomerAddressesByPartyId,
  mapCustomerAddress,
} = require('@/components/ecommerce/address/customerAddress.helper');

// Get Party

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next) => {
  const { party_id } = req.params;

  const db = await Database.getConnection();

  try {
    const party = await db.queryOne(`
      SELECT
        p.*,
        st.name AS state_name,
        ct.name AS city_name,
        ast.name AS associated_store_name
      FROM parties p
      LEFT JOIN states st ON st.id = p.state_id
      LEFT JOIN cities ct ON ct.id = p.city_id
      LEFT JOIN stores ast ON ast.id = p.associated_store_id AND p.type = 'store'
      WHERE p.id = $1
    `, [party_id]);

    if (!party) throw new ServerError('NOT_FOUND', 'Party not found.');

    const numbers = await db.queryAll(`
      SELECT * FROM party_numbers WHERE party_id = $1
    `, [party_id]);

    party.numbers = numbers;

    if (party.type === 'customer') {
      const addresses = await listCustomerAddressesByPartyId(db, party_id);
      party.addresses = addresses.map(mapCustomerAddress);
    }

    checkParty(req, party.store_id, party.type, 'read');

    party.priority_type = String(party.priority_type ?? 'a').trim();
    res.status(200).json(maskPartyPhone(req.user, party));
  } catch (error) {
    next(error);
  } finally {
    db.release();
  }
};
