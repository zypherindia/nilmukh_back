const { getCartSummary } = require('./cart.helper');

exports.controller = async (req, res, next, db) => {
  try {
    const cart = await getCartSummary(
      db,
      req.customer.party_id,
      req.customer.store_id,
    );

    return res.status(200).json({ cart });
  } catch (error) {
    next(error);
  }
};
