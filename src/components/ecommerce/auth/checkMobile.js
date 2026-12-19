const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { findStoreCustomerByPhone } = require('./ecommerceCustomer.helper');

exports.validationSchema = {
  body: Joi.object({
    store_id: Schema.uuid().required(),
    phone_number: Schema.phoneNumber().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  const { store_id, phone_number } = req.body;

  try {
    const customer = await findStoreCustomerByPhone(db, store_id, phone_number);

    return res.status(200).json({
      is_registered: !!customer,
    });
  } catch (error) {
    next(error);
  }
};
