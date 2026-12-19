const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const { attachInfluencerByCode } = require('@/components/ecommerce/influencer/influencer.helper');
const {
  createCustomerSession,
  findStoreCustomerByPhone,
  mapCustomerResponse,
  verifyCustomerPassword,
} = require('./ecommerceCustomer.helper');

exports.validationSchema = {
  body: Joi.object({
    store_id: Schema.uuid().required(),
    phone_number: Schema.phoneNumber().required(),
    password: Schema.password().required(),
    influencer_code: Joi.string().trim().max(50).allow('', null).optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, phone_number, password, influencer_code } = req.body;

  try {
    const customer = await findStoreCustomerByPhone(db, store_id, phone_number);

    if (!customer) {
      throw new ServerError(
        'NOT_FOUND',
        'Mobile number not registered. Please create an account first.',
      );
    }

    const isValidPassword = await verifyCustomerPassword(customer, password);
    if (!isValidPassword) {
      throw new ServerError(
        'INVALID_DATA',
        'Incorrect mobile number or password.',
      );
    }

    const { authToken } = await createCustomerSession(db, req, customer.id);
    // First influencer wins — already-linked customers are not reassigned.
    const influence = await attachInfluencerByCode(db, customer.id, influencer_code, 'web');

    return res.status(200).json({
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
    next(error);
  }
};
