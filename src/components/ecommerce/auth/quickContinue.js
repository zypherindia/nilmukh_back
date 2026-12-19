const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { attachInfluencerByCode } = require('@/components/ecommerce/influencer/influencer.helper');
const {
  createCustomerSession,
  createEcommerceCustomer,
  findStoreCustomerByPhone,
  mapCustomerResponse,
} = require('./ecommerceCustomer.helper');

exports.validationSchema = {
  body: Joi.object({
    store_id: Schema.uuid().required(),
    phone_number: Schema.phoneNumber().required(),
    name: Schema.name().required(),
    influencer_code: Joi.string().trim().max(50).allow('', null).optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, phone_number, name, influencer_code } = req.body;
  const trimmedName = name.trim();

  try {
    await db.query('BEGIN');

    try {
      const existing = await findStoreCustomerByPhone(db, store_id, phone_number);
      let customer;

      if (existing) {
        customer = await db.queryOne(
          `
            UPDATE parties
            SET name = $1, updated_at = NOW()
            WHERE id = $2
              AND is_deleted = false
            RETURNING *
          `,
          [trimmedName, existing.id],
        );
      } else {
        customer = await createEcommerceCustomer(
          db,
          store_id,
          phone_number,
          trimmedName,
          '',
          null,
        );
      }

      const { authToken } = await createCustomerSession(db, req, customer.id);
      // First influencer wins — already-linked customers are not reassigned.
      const influence = await attachInfluencerByCode(db, customer.id, influencer_code, 'web');

      await db.query('COMMIT');

      return res.status(existing ? 200 : 201).json({
        token_type: 'access',
        token: authToken,
        is_new_customer: !existing,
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
