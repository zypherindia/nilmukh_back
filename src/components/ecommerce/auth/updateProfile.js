const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { mapCustomerResponse } = require('./ecommerceCustomer.helper');

exports.validationSchema = {
  body: Joi.object({
    name: Schema.name().required(),
   address: Schema.address().allow('').optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { name, address } = req.body;

  try {
    const party = await db.queryOne(
      `
        UPDATE parties
        SET name = $1,
            address = $2,
            updated_at = NOW()
        WHERE id = $3
          AND store_id = $4
          AND type = 'customer'
          AND is_deleted = false
        RETURNING *
      `,
      [name.trim(), String(address || '').trim(), req.customer.party_id, req.customer.store_id],
    );

    if (!party) {
      throw new ServerError('NOT_FOUND', 'Customer not found');
    }

    return res.status(200).json({
      customer: mapCustomerResponse(party),
    });
  } catch (error) {
    next(error);
  }
};
