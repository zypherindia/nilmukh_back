const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const {
  assertCustomerPartyAccess,
  clearDefaultAddresses,
  mapCustomerAddress,
} = require('./customerAddress.helper');

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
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
  assertCustomerPartyAccess(req, partyId);

  try {
    await db.query('BEGIN');

    if (data.is_default) {
      await clearDefaultAddresses(db, partyId);
    }

    const hasDefault = await db.queryOne(
      `
        SELECT id
        FROM customer_addresses
        WHERE party_id = $1 AND is_default = true
        LIMIT 1
      `,
      [partyId],
    );

    const shouldBeDefault = data.is_default || !hasDefault;

    if (shouldBeDefault && !data.is_default) {
      await clearDefaultAddresses(db, partyId);
    }

    const address = await db.namedQueryOne(
      `
        INSERT INTO customer_addresses (
          party_id,
          full_name,
          mobile,
          house_no,
          office_name,
          landmark,
          address_line_1,
          address_line_2,
          city,
          state,
          country,
          pincode,
          is_default
        )
        VALUES (
          $party_id,
          $full_name,
          $mobile,
          $house_no,
          $office_name,
          $landmark,
          $address_line_1,
          $address_line_2,
          $city,
          $state,
          $country,
          $pincode,
          $is_default
        )
        RETURNING *
      `,
      {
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

    return res.status(201).json({
      address: mapCustomerAddress(address),
    });
  } catch (error) {
    await db.query('ROLLBACK');
    next(error);
  }
};
