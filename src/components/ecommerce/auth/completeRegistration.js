const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { attachInfluencerByCode } = require('@/components/ecommerce/influencer/influencer.helper');
const {
  createCustomerSession,
  createEcommerceCustomer,
  mapCustomerResponse,
} = require('./ecommerceCustomer.helper');

exports.validationSchema = {
  body: Joi.object({
    store_id: Schema.uuid().required(),
    phone_number: Schema.phoneNumber().required(),
    name: Schema.name().required(),
    address: Schema.address().allow('').optional(),
    password: Joi.string().min(6).max(30).allow('', null).optional(),
    influencer_code: Joi.string().trim().max(50).allow('', null).optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, phone_number, name, address, password, influencer_code } = req.body;

  try {
    await db.query('BEGIN');

    try {
      const customer = await createEcommerceCustomer(
        db,
        store_id,
        phone_number,
        name.trim(),
        String(address || '').trim(),
        password,
      );

      const { authToken } = await createCustomerSession(db, req, customer.id);
      // First influencer wins — already-linked customers are not reassigned.
      const influence = await attachInfluencerByCode(db, customer.id, influencer_code, 'web');

      await db.query('COMMIT');

      return res.status(201).json({
        token_type: 'access',
        token: authToken,
        customer: mapCustomerResponse(customer),
        influencer: {
          attached: influence.attached,
          already_linked: influence.already_linked,
          influencer_id: influence.influencer_id,
        },
      });
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    next(error);
  }
};
