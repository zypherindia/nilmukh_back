const Joi = require('joi');
const Database = require('@/service/database');
const jwt = require('@/utils/jwtToken');
const ServerError = require('@/utils/serverError');
const getTransaction = require('./getTransaction');

exports.validationSchema = {
  query: Joi.object({
    token: Joi.string().required(),
  }),
};

/**
 * Public endpoint: JWT must be signed with the same secret, type `invoice_export`,
 * and include `transaction_id`. Used for invoice download links without session auth.
 *
 * @param {AppRequest} req
 */
exports.controller = async (req, res, next) => {
  const { token } = req.customQuery;

  const payload = jwt.decode(token);
  if (!payload) {
    throw new ServerError('UNAUTHORIZED', 'Invalid or expired token');
  }
  if (payload.type !== 'invoice_export' || !payload.transaction_id) {
    throw new ServerError('UNAUTHORIZED', 'Invalid token');
  }

  const db = await Database.getConnection();
  try {
    const transaction = await getTransaction.getTransactionDetail(db, payload.transaction_id);
    res.send(transaction);
  } finally {
    db.release();
  }
};
