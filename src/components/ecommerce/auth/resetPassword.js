const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const ServerError = require('@/utils/serverError');
const {
  decodePasswordResetToken,
  findStoreCustomerByPhone,
  updateCustomerPassword,
} = require('./ecommerceCustomer.helper');

exports.validationSchema = {
  body: Joi.object({
    reset_token: Joi.string().required(),
    password: Schema.password().min(6).required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { reset_token, password } = req.body;

  try {
    const { store_id, phone_number } = decodePasswordResetToken(reset_token);

    const customer = await findStoreCustomerByPhone(db, store_id, phone_number);
    if (!customer) {
      throw new ServerError('NOT_FOUND', 'Customer not found. Please register first.');
    }

    await updateCustomerPassword(db, customer.id, password);

    return res.status(200).json({
      success: true,
      message: 'Password reset successfully. Please login with your new password.',
    });
  } catch (error) {
    next(error);
  }
};
