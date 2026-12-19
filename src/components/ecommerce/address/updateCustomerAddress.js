const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  assertCustomerPartyAccess,
  clearDefaultAddresses,
  getCustomerAddressById,
  mapCustomerAddress,
} = require('./customerAddress.helper');

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
    address_id: Schema.uuid().required(),
  }),
  body: Joi.object({
    full_name: Schema.name().required(),
    mobile: Schema.phoneNumber().required(),
    house_no: Joi.string().max(255).allow('', null).optional(),
    office_name: Joi.string().max(255).allow('', null).optional(),
    landmark: Joi.string().max(255).allow('', null).optional(),
    address_line_1: Joi.string().max(1000).required(),
    address_line_2: Joi.string().max(1000).allow('', null).optional(),
    city: Joi.string().max(100).required(),
    state: Joi.string().max(100).required(),
    country: Joi.string().max(100).default('India'),
    pincode: Joi.string().pattern(/^\d+$/).required().messages({
      'string.pattern.base': 'Enter a valid pincode',
    }),
    is_default: Joi.boolean().default(false),
  }),
};

exports.controller = async (req, res, next, db) => {
  const data = req.body;
  const partyId = req.params.party_id;
  const addressId = req.params.address_id;

  assertCustomerPartyAccess(req, partyId);

  try {
    await db.query('BEGIN');

    const existing = await getCustomerAddressById(db, partyId, addressId, true);
    if (!existing) {
      throw new ServerError('NOT_FOUND', 'Address not found');
    }

    if (data.is_default) {
      await db.query(
        `
          UPDATE customer_addresses
          SET is_default = false, updated_at = NOW()
          WHERE party_id = $1 AND id != $2 AND is_default = true
        `,
        [partyId, addressId],
      );
    }

    const otherAddress = await db.queryOne(
      `
        SELECT id
        FROM customer_addresses
        WHERE party_id = $1 AND id != $2
        LIMIT 1
      `,
      [partyId, addressId],
    );

    const shouldBeDefault = data.is_default || !otherAddress;

    if (!shouldBeDefault && existing.is_default) {
      await db.query(
        `
          UPDATE customer_addresses
          SET is_default = true, updated_at = NOW()
          WHERE id = (
            SELECT id
            FROM customer_addresses
            WHERE party_id = $1 AND id != $2
            ORDER BY created_at ASC
            LIMIT 1
          )
        `,
        [partyId, addressId],
      );
    }

    const address = await db.namedQueryOne(
      `
        UPDATE customer_addresses
        SET
          full_name = $full_name,
          mobile = $mobile,
          house_no = $house_no,
          office_name = $office_name,
          landmark = $landmark,
          address_line_1 = $address_line_1,
          address_line_2 = $address_line_2,
          city = $city,
          state = $state,
          country = $country,
          pincode = $pincode,
          is_default = $is_default,
          updated_at = NOW()
        WHERE id = $id AND party_id = $party_id
        RETURNING *
      `,
      {
        id: addressId,
        party_id: partyId,
        full_name: data.full_name.trim(),
        mobile: data.mobile,
        house_no: data.house_no?.trim() || null,
        office_name: data.office_name?.trim() || null,
        landmark: data.landmark?.trim() || null,
        address_line_1: data.address_line_1.trim(),
        address_line_2: data.address_line_2?.trim() || null,
        city: data.city.trim(),
        state: data.state.trim(),
        country: data.country?.trim() || 'India',
        pincode: data.pincode.trim(),
        is_default: shouldBeDefault,
      },
    );

    await db.query('COMMIT');

    return res.status(200).json({
      address: mapCustomerAddress(address),
    });
  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  }
};
