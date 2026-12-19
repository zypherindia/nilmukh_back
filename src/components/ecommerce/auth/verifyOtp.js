const Joi = require('joi');
const ServerError = require('@/utils/serverError');
const { attachInfluencerByCode } = require('@/components/ecommerce/influencer/influencer.helper');
const {
  createCustomerSession,
  createPasswordResetToken,
  createRegistrationToken,
  findStoreCustomerByPhone,
  mapCustomerResponse,
  verifyOtpToken,
} = require('./ecommerceCustomer.helper');

exports.validationSchema = {
  body: Joi.object({
    verification_token: Joi.string().required(),
    code: Joi.string().length(6).required(),
    influencer_code: Joi.string().trim().max(50).allow('', null).optional(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { verification_token, code, influencer_code } = req.body;

  try {
    const tokenData = await verifyOtpToken(db, verification_token, code);
    const { store_id, phone_number, purpose } = tokenData;

    if (purpose === 'register') {
      const registrationToken = createRegistrationToken(store_id, phone_number);

      return res.status(200).json({
        token_type: 'registration',
        registration_token: registrationToken,
        is_new_customer: true,
        mobile: phone_number,
      });
    }

    if (purpose === 'reset_password') {
      const customer = await findStoreCustomerByPhone(db, store_id, phone_number);
      if (!customer) {
        throw new ServerError('NOT_FOUND', 'Customer not found. Please register first.');
      }

      const resetToken = createPasswordResetToken(store_id, phone_number);

      return res.status(200).json({
        token_type: 'password_reset',
        reset_token: resetToken,
        mobile: phone_number,
      });
    }

    const customer = await findStoreCustomerByPhone(db, store_id, phone_number);
    if (!customer) {
      throw new ServerError('NOT_FOUND', 'Customer not found. Please register first.');
    }

    const { authToken } = await createCustomerSession(db, req, customer.id);
    // First influencer wins — already-linked customers are not reassigned.
    const influence = await attachInfluencerByCode(db, customer.id, influencer_code, 'web');

    return res.status(200).json({
      token_type: 'access',
      token: authToken,
      is_new_customer: false,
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
