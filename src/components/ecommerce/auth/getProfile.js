const ServerError = require('@/utils/serverError');
const { mapCustomerResponse } = require('./ecommerceCustomer.helper');

exports.controller = async (req, res, next, db) => {
  try {
    const party = await db.queryOne(
      `
        SELECT *
        FROM parties
        WHERE id = $1
          AND store_id = $2
          AND type = 'customer'
          AND is_deleted = false
      `,
      [req.customer.party_id, req.customer.store_id],
    );

    if (!party) {
      throw new ServerError('NOT_FOUND', 'Customer not found');
    }

    return res.status(200).json({
      customer: mapCustomerResponse(party),
    });
  } catch (error) {
    next(error);
  }
};
