const {
  listCustomerAddressesByPartyId,
  mapCustomerAddress,
} = require('@/components/ecommerce/address/customerAddress.helper');

exports.controller = async (req, res, next, db) => {
  try {
    const party_id = req.customer.party_id;
    const rows = await listCustomerAddressesByPartyId(db, party_id);

    return res.status(200).json({
      party_id,
      addresses: rows.map(mapCustomerAddress),
    });
  } catch (error) {
    next(error);
  }
};
