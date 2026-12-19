const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  assertPhoneAvailableForRegistration,
  createOtpVerification,
  findStoreCustomerByPhone,
} = require('./ecommerceCustomer.helper');

exports.validationSchema = {
  body: Joi.object({
    store_id: Schema.uuid().required(),
    phone_number: Schema.phoneNumber().required(),
    purpose: Joi.string().valid('login', 'register', 'reset_password').required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, phone_number, purpose } = req.body;

  try {
    const customer = await findStoreCustomerByPhone(db, store_id, phone_number);

    if ((purpose === 'login' || purpose === 'reset_password') && !customer) {
      throw new ServerError(
        'NOT_FOUND',
        'Mobile number not registered. Please create an account first.',
      );
    }

    if (purpose === 'register') {
      await assertPhoneAvailableForRegistration(db, store_id, phone_number);
    }

    const otpPayload = await createOtpVerification(db, req, {
      store_id,
      phone_number,
      purpose,
      party_id: customer?.id || null,
    });

    return res.status(200).json({
      token_type: 'verification',
      is_registered: !!customer,
      ...otpPayload,
    });
  } catch (error) {
    next(error);
  }
};
