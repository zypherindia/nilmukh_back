const Joi = require('joi');
const Schema = require('@/config/validationSchema');
const {
  assertCustomerPartyAccess,
  listCustomerAddressesByPartyId,
  mapCustomerAddress,
} = require('./customerAddress.helper');

exports.validationSchema = {
  params: Joi.object({
    party_id: Schema.uuid().required(),
  }),
};

exports.controller = async (req, res, next, db) => {
  try {
    const { party_id } = req.params;
    assertCustomerPartyAccess(req, party_id);

    const rows = await listCustomerAddressesByPartyId(db, party_id);

    return res.status(200).json({
      party_id,
      addresses: rows.map(mapCustomerAddress),
    });
  } catch (error) {
    next(error);
  }
};
