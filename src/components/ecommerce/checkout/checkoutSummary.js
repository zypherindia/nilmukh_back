const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const { getOrCreateActiveCart, setCartCustomerAddress } = require('@/components/ecommerce/cart/cart.helper');
const { buildCheckoutContext } = require('@/components/ecommerce/checkout/checkout.helper');

exports.validationSchema = {
  body: Joi.object({
    addressId: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  try {
    const { addressId } = req.body;
    const { party_id, store_id } = req.customer;

    const cart = await getOrCreateActiveCart(db, party_id, store_id);
    const address = await setCartCustomerAddress(db, cart.id, party_id, addressId);

    const { summary } = await buildCheckoutContext(db, party_id, store_id, addressId, {
      address,
    });

    return res.status(200).json({ summary });
  } catch (error) {
    next(error);
  }
};
